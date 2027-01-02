/**
 * Comment Modal - Nocturnal Discussion Modal
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { X, Send, Trash2, Edit2, Loader2, RefreshCw } from 'lucide-react';
import ConfirmationModal from '@/components/common/ConfirmationModal';
import { usePagedList } from '@/hooks/usePagedList';
import { apiClient, failureReason } from '@/services/api.js';
import { askMember, useAuthStore } from '@/store/useAuthStore';
import { useLocale } from '@/store/useLocaleStore';
import ListEnd from '../ListEnd';
import './CommentModal.css';

const LONGEST = 5000; // in server/src/routes/interactions.ts

/** @param {string} ownerId Whose song it is: they may take down any comment */
export default function CommentModal({ projectId, ownerId, isOpen, onClose, initialCommentCount = 0, onCommentCountChange }) {
  const { locale, t } = useLocale();
  const [newComment, setNewComment] = useState('');
  const [replyingTo, setReplyingTo] = useState(null);
  const [replyText, setReplyText] = useState('');
  const [deleting, setDeleting] = useState(null); // { id, replies, busy, error }
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [commentCount, setCommentCount] = useState(initialCommentCount);
  const [editingComment, setEditingComment] = useState(null);
  const [editText, setEditText] = useState('');
  const textareaRef = useRef(null);

  const fetchPage = useMemo(() => (isOpen && projectId ? (page, limit) => apiClient.getComments(projectId, page, limit) : null), [isOpen, projectId]);
  const list = usePagedList(fetchPage, 'comments');
  const { items: comments, answer, update } = list;

  const count = (now) => {
    setCommentCount(now);
    onCommentCountChange?.(now);
  };
  useEffect(() => { if (answer) setCommentCount(answer.commentCount ?? 0); }, [answer]);

  useEffect(() => {
    const box = textareaRef.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`; // with its borders
  }, [newComment, isOpen]);

  /** One at a time. What was written stays where it is until the server has it. */
  const send = async (job, failed) => {
    if (isSubmitting || !askMember()) return;
    setIsSubmitting(true);
    try {
      await job();
    } catch (error) {
      console.error('Comment not sent:', error);
      apiClient.showToast(t(failed), 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitComment = () => newComment.trim() && send(async () => {
    const { comment, commentCount: now } = await apiClient.addComment(projectId, newComment.trim());
    update((all) => [comment, ...all]);
    count(now);
    setNewComment('');
  }, 'media.commentFailed');

  const handleSubmitReply = (parentId) => replyText.trim() && send(async () => {
    const { comment, commentCount: now } = await apiClient.addComment(projectId, replyText.trim(), parentId);
    update((all) => all.map((c) => (c.id === parentId ? { ...c, replies: [...(c.replies || []), comment] } : c)));
    count(now);
    setReplyText('');
    setReplyingTo(null);
  }, 'media.replyFailed');

  const handleStartEdit = (comment) => {
    setEditingComment(comment.id);
    setEditText(comment.text);
  };

  const handleCancelEdit = () => {
    setEditingComment(null);
    setEditText('');
  };

  const handleSaveEdit = (commentId) => editText.trim() && send(async () => {
    const { text } = await apiClient.updateComment(commentId, editText.trim());
    const edit = (comment) => (comment.id === commentId ? { ...comment, text } : comment);
    update((all) => all.map((comment) => ({ ...edit(comment), replies: comment.replies?.map(edit) })));
    handleCancelEdit();
  }, 'media.commentEditFailed');

  const askToDelete = ({ id, replies }) => setDeleting({ id, replies: replies?.length || 0 });

  const handleDeleteComment = async () => {
    const { id } = deleting;
    setDeleting((now) => ({ ...now, busy: true, error: null }));
    try {
      const { commentCount: now } = await apiClient.deleteComment(id);
      count(now);
    } catch (error) {
      if (error.status !== 404) { // gone already is as good as deleted
        setDeleting((now) => ({ ...now, busy: false, error: failureReason(error) }));
        return;
      }
    }
    if (comments.some((comment) => comment.id === id)) list.remove(id);
    else update((all) => all.map((comment) => ({ ...comment, replies: comment.replies?.filter((reply) => reply.id !== id) })));
    setDeleting(null);
  };

  if (!isOpen) return null;

  const modalContent = (
    <>
    <div className="comment-modal-overlay" onClick={onClose}>
      <div className="comment-modal" onClick={(e) => e.stopPropagation()}>
        <div className="comment-modal__header">
          <h2>
            {t('media.commentsTitle')} <span>({commentCount})</span>
          </h2>
          <button type="button" className="comment-modal__close" aria-label={t('auth.close')} onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="comment-modal__content">
          {list.error ? (
            <div className="comment-modal__empty" role="alert">
              <p>{t('media.commentsFailed')}: {list.error}</p>
              <button type="button" className="comment-item__action" onClick={list.reload}><RefreshCw size={13} />{t('media.retry')}</button>
            </div>
          ) : comments.length === 0 && (list.loading || list.hasMore) ? (
            <div className="comment-modal__empty" role="status">{t('media.commentsLoading')}</div>
          ) : comments.length === 0 ? (
            <div className="comment-modal__empty">{t('media.commentsEmpty')}</div>
          ) : (
            <div className="comment-modal__comments">
              {comments.map((comment) => (
                <CommentItem
                  key={comment.id}
                  comment={comment}
                  replyingTo={replyingTo}
                  setReplyingTo={setReplyingTo}
                  replyText={replyText}
                  setReplyText={setReplyText}
                  onReply={handleSubmitReply}
                  editingComment={editingComment}
                  editText={editText}
                  setEditText={setEditText}
                  onStartEdit={handleStartEdit}
                  onCancelEdit={handleCancelEdit}
                  onSaveEdit={handleSaveEdit}
                  onDelete={askToDelete}
                  ownerId={ownerId}
                  isSubmitting={isSubmitting}
                  locale={locale}
                  t={t}
                />
              ))}
              <ListEnd list={list} />
            </div>
          )}
        </div>

        <div className="comment-modal__input">
          <textarea
            ref={textareaRef}
            className="comment-modal__textarea"
            placeholder={t('media.commentPlaceholder')}
            value={newComment}
            onChange={(e) => setNewComment(e.target.value)}
            maxLength={LONGEST}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                handleSubmitComment();
              }
            }}
            rows={1}
          />
          <button
            type="button"
            className="comment-modal__submit"
            onClick={handleSubmitComment}
            disabled={!newComment.trim() || isSubmitting}
            aria-label={t('media.comment')}
          >
            {isSubmitting && !replyingTo && !editingComment ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
          </button>
        </div>
      </div>
    </div>
    <ConfirmationModal
      isOpen={Boolean(deleting)}
      variant="danger"
      title={t('media.commentDeleteTitle')}
      message={t(deleting?.replies ? 'media.commentDeleteReplies' : 'media.commentDeleteText', { n: deleting?.replies })}
      confirmText={t('media.delete')}
      cancelText={t('media.cancel')}
      busy={deleting?.busy}
      busyText={t('media.deleting')}
      error={deleting?.error}
      onConfirm={handleDeleteComment}
      onCancel={() => setDeleting(null)}
    />
    </>
  );

  return ReactDOM.createPortal(modalContent, document.body);
}

function CommentItem({
  comment,
  replyingTo,
  setReplyingTo,
  replyText,
  setReplyText,
  onReply,
  editingComment,
  editText,
  setEditText,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
  ownerId,
  isSubmitting,
  locale,
  t,
}) {
  const userId = useAuthStore((state) => state.user?.id);
  const isOwnComment = Boolean(userId) && comment.author?.id === userId;
  const mayDelete = isOwnComment || (Boolean(userId) && ownerId === userId);
  const isReply = Boolean(comment.parentId);
  const isEditing = editingComment === comment.id;

  return (
    <div className="comment-item">
      <div className="comment-item__avatar">
        {comment.author?.avatarUrl ? (
          <img src={comment.author.avatarUrl} alt={comment.author.username} />
        ) : (
          <div className="comment-item__avatar-placeholder">
            {comment.author?.username?.charAt(0).toUpperCase() || 'U'}
          </div>
        )}
      </div>

      <div className="comment-item__content">
        <div className="comment-item__header">
          <span className="comment-item__author">{comment.author?.username || '—'}</span>
          <span className="comment-item__time">
            {new Date(comment.createdAt).toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-US')}
          </span>
        </div>

        {isEditing ? (
          <div className="comment-item__edit">
            <textarea
              className="comment-item__edit-textarea"
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              maxLength={LONGEST}
              disabled={isSubmitting}
              rows={2}
            />
            <div className="comment-item__edit-actions">
              <button type="button" onClick={() => onSaveEdit(comment.id)} disabled={!editText.trim() || isSubmitting}>{t(isSubmitting ? 'media.saving' : 'media.save')}</button>
              <button type="button" onClick={onCancelEdit} disabled={isSubmitting}>{t('media.cancel')}</button>
            </div>
          </div>
        ) : (
          <div className="comment-item__text">{comment.text}</div>
        )}

        <div className="comment-item__actions">
          {!isReply && (
            <button
              type="button"
              className="comment-item__action"
              onClick={() => setReplyingTo(replyingTo === comment.id ? null : comment.id)}
            >
              {t('media.reply')}
            </button>
          )}
          {isOwnComment && (
            <button type="button" className="comment-item__action" title={t('media.edit')} aria-label={t('media.edit')} disabled={isSubmitting} onClick={() => onStartEdit(comment)}>
              <Edit2 size={13} />
            </button>
          )}
          {mayDelete && (
            <button type="button" className="comment-item__action" title={t('media.delete')} aria-label={t('media.delete')} onClick={() => onDelete(comment)}>
              <Trash2 size={13} />
            </button>
          )}
        </div>

        {replyingTo === comment.id && (
          <div className="comment-item__reply-input">
            <textarea
              className="comment-item__reply-textarea"
              placeholder={t('media.replyPlaceholder')}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              maxLength={LONGEST}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  onReply(comment.id);
                }
              }}
              rows={2}
            />
            <div className="comment-item__reply-actions">
              <button type="button" onClick={() => onReply(comment.id)} disabled={!replyText.trim() || isSubmitting}>
                {t(isSubmitting ? 'media.sending' : 'media.reply')}
              </button>
              <button type="button" onClick={() => setReplyingTo(null)}>{t('media.cancel')}</button>
            </div>
          </div>
        )}

        {comment.replies && comment.replies.length > 0 && (
          <div className="comment-item__replies">
            {comment.replies.map((reply) => (
              <CommentItem
                key={reply.id}
                comment={reply}
                replyingTo={replyingTo}
                setReplyingTo={setReplyingTo}
                replyText={replyText}
                setReplyText={setReplyText}
                onReply={onReply}
                editingComment={editingComment}
                editText={editText}
                setEditText={setEditText}
                onStartEdit={onStartEdit}
                onCancelEdit={onCancelEdit}
                onSaveEdit={onSaveEdit}
                onDelete={onDelete}
                ownerId={ownerId}
                isSubmitting={isSubmitting}
                locale={locale}
                t={t}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
