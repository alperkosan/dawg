/**
 * Comment Modal - Nocturnal Discussion Modal
 */

import React, { useState, useEffect, useRef } from 'react';
import ReactDOM from 'react-dom';
import { X, Send, Trash2, Edit2 } from 'lucide-react';
import { apiClient } from '@/services/api.js';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocale } from '@/store/useLocaleStore';
import './CommentModal.css';

export default function CommentModal({ projectId, isOpen, onClose, initialCommentCount = 0, onCommentCountChange }) {
  const { locale, t } = useLocale();
  const [comments, setComments] = useState([]);
  const [newComment, setNewComment] = useState('');
  const [replyingTo, setReplyingTo] = useState(null);
  const [replyText, setReplyText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [commentCount, setCommentCount] = useState(initialCommentCount);
  const [editingComment, setEditingComment] = useState(null);
  const [editText, setEditText] = useState('');
  const textareaRef = useRef(null);
  const replyTextareaRef = useRef(null);

  useEffect(() => {
    if (isOpen && projectId) {
      loadComments();
    }
  }, [isOpen, projectId]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
    }
  }, [newComment, replyText, editText]);

  const loadComments = async () => {
    setIsLoading(true);
    try {
      const response = await apiClient.getComments(projectId, 1, 100);
      setComments(response.comments || []);
      setCommentCount(response.commentCount ?? 0);
    } catch (error) {
      console.error('Failed to load comments:', error);
      apiClient.showToast(locale === 'tr' ? 'Yorumlar yüklenemedi' : 'Failed to load comments', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmitComment = async () => {
    if (!newComment.trim() || isSubmitting) return;

    setIsSubmitting(true);
    try {
      const response = await apiClient.addComment(projectId, newComment.trim());
      setComments((prev) => [response.comment, ...prev]);
      const newCount = commentCount + 1;
      setCommentCount(newCount);
      onCommentCountChange?.(newCount);
      setNewComment('');
    } catch (error) {
      console.error('Failed to add comment:', error);
      apiClient.showToast(locale === 'tr' ? 'Yorum eklenemedi' : 'Failed to add comment', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitReply = async (parentId) => {
    if (!replyText.trim() || isSubmitting) return;

    setIsSubmitting(true);
    try {
      const response = await apiClient.addComment(projectId, replyText.trim(), parentId);
      setComments((prev) =>
        prev.map((comment) => {
          if (comment.id === parentId) {
            return {
              ...comment,
              replies: [...(comment.replies || []), response.comment],
            };
          }
          return comment;
        })
      );
      const newCount = commentCount + 1;
      setCommentCount(newCount);
      onCommentCountChange?.(newCount);
      setReplyText('');
      setReplyingTo(null);
    } catch (error) {
      console.error('Failed to add reply:', error);
      apiClient.showToast(locale === 'tr' ? 'Yanıt eklenemedi' : 'Failed to add reply', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStartEdit = (comment) => {
    setEditingComment(comment.id);
    setEditText(comment.text);
  };

  const handleCancelEdit = () => {
    setEditingComment(null);
    setEditText('');
  };

  const handleSaveEdit = async (commentId) => {
    if (!editText.trim()) return;
    try {
      const { text } = await apiClient.updateComment(commentId, editText.trim());
      const edit = (comment) => (comment.id === commentId ? { ...comment, text } : comment);
      setComments((prev) => prev.map((comment) => ({ ...edit(comment), replies: comment.replies?.map(edit) })));
      handleCancelEdit();
    } catch (error) {
      console.error('Failed to edit comment:', error); // the API client shows the message
    }
  };

  const handleDeleteComment = async (commentId) => {
    if (!confirm(locale === 'tr' ? 'Bu yorumu silmek istiyor musun?' : 'Delete this comment?')) return;
    try {
      const { commentCount: newCount } = await apiClient.deleteComment(commentId);
      const others = (list) => list?.filter((comment) => comment.id !== commentId);
      setComments((prev) => others(prev).map((comment) => ({ ...comment, replies: others(comment.replies) })));
      setCommentCount(newCount);
      onCommentCountChange?.(newCount);
    } catch (error) {
      console.error('Failed to delete comment:', error); // the API client shows the message
    }
  };

  if (!isOpen) return null;

  const modalContent = (
    <div className="comment-modal-overlay" onClick={onClose}>
      <div className="comment-modal" onClick={(e) => e.stopPropagation()}>
        <div className="comment-modal__header">
          <h2>
            {t('media.commentsTitle')} <span>({commentCount})</span>
          </h2>
          <button type="button" className="comment-modal__close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="comment-modal__content">
          {isLoading ? (
            <div className="comment-modal__empty">{t('media.commentsLoading')}</div>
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
                  onDelete={handleDeleteComment}
                  replyTextareaRef={replyTextareaRef}
                  locale={locale}
                  t={t}
                />
              ))}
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
          >
            <Send size={15} />
          </button>
        </div>
      </div>
    </div>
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
  replyTextareaRef,
  locale,
  t,
}) {
  const userId = useAuthStore((state) => state.user?.id);
  const isOwnComment = Boolean(userId) && comment.author?.id === userId;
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
          <span className="comment-item__author">{comment.author?.username || 'Prodüktör'}</span>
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
              rows={2}
            />
            <div className="comment-item__edit-actions">
              <button type="button" onClick={() => onSaveEdit(comment.id)}>{t('media.save')}</button>
              <button type="button" onClick={onCancelEdit}>{t('media.cancel')}</button>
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
            <>
              <button type="button" className="comment-item__action" onClick={() => onStartEdit(comment)}>
                <Edit2 size={13} />
              </button>
              <button type="button" className="comment-item__action" onClick={() => onDelete(comment.id)}>
                <Trash2 size={13} />
              </button>
            </>
          )}
        </div>

        {replyingTo === comment.id && (
          <div className="comment-item__reply-input">
            <textarea
              ref={replyTextareaRef}
              className="comment-item__reply-textarea"
              placeholder={t('media.replyPlaceholder')}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  onReply(comment.id);
                }
              }}
              rows={2}
            />
            <div className="comment-item__reply-actions">
              <button type="button" onClick={() => onReply(comment.id)} disabled={!replyText.trim()}>
                {t('media.reply')}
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
                replyTextareaRef={replyTextareaRef}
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
