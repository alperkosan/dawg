import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FolderPlus, FolderUp, Upload, Search, X } from 'lucide-react';
import { FileTreeNode } from './FileTreeNode';
import ChannelContextMenu from '@/components/ChannelContextMenu';
import { FileBrowserPreview } from './FileBrowserPreview';
import { DeleteSounds } from './DeleteSounds';
import { UploadCards } from './UploadCard';
import { isFromLibrary } from './libraryDrag';
import StorageMeter from '@/components/common/StorageMeter';
import { closedFolders, findNode, isOwn, uploadTarget, useFileBrowserStore } from '@/store/useFileBrowserStore';
import { fromDrop, fromFiles, fromFolder, PACK_ACCEPT } from '@/lib/audio/soundSources';
import { MAX_SOUND_SIZE } from '@/lib/audio/soundFile';
import { formatBytes } from '@/lib/utils/formatBytes';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocale } from '@/store/useLocaleStore';
import { FILE_SYSTEM_TYPES } from '@/config/constants';

function filterTreeNodes(nodes, query) {
    if (!query) return nodes;
    const q = query.toLowerCase();
    return nodes.reduce((acc, node) => {
        const nameMatch = node.name?.toLowerCase().includes(q);
        if (node.type === 'folder' && Array.isArray(node.children)) {
            const filteredChildren = filterTreeNodes(node.children, query);
            if (nameMatch || filteredChildren.length > 0) {
                acc.push({
                    ...node,
                    children: nameMatch ? node.children : filteredChildren,
                });
            }
        } else if (nameMatch) {
            acc.push(node);
        }
        return acc;
    }, []);
}

/** The member's folders with their place: "Vocals / Takes". What is in one of `except` is left out with it. */
function ownFolders(node, except, path = []) {
    return (node.children || []).flatMap((child) => {
        if (!uploadTarget(child) || except.has(child.id)) return [];
        const here = [...path, child.name];
        return [{ id: child.id, name: here.join(' / ') }, ...ownFolders(child, except, here)];
    });
}

/** What can be seen, from top to bottom */
const rowsOf = (nodes, closed) =>
    nodes.flatMap((node) => [node, ...(node.children && !closed.has(node.id) ? rowsOf(node.children, closed) : [])]);

function Problem({ text, onRetry }) {
    const { t } = useLocale();
    return (
        <div className="file-browser__problem" role="alert">
            <p>{text}</p>
            <button type="button" onClick={onRetry}>{t('browser.retry')}</button>
        </div>
    );
}

export default function FileBrowserPanel() {
    const { t, locale } = useLocale();
    const [searchQuery, setSearchQuery] = useState('');
    const query = searchQuery.trim();
    const fileTree = useFileBrowserStore((s) => s.fileTree);
    const selectedNode = useFileBrowserStore((s) => s.selectedNode);
    const closed = useFileBrowserStore(closedFolders);
    const quota = useFileBrowserStore((s) => s.quota);
    const manifestLoaded = useFileBrowserStore((s) => s.manifestLoaded);
    const userAssetsLoaded = useFileBrowserStore((s) => s.userAssetsLoaded);
    const userAssetsError = useFileBrowserStore((s) => s.userAssetsError);
    const systemAssetsError = useFileBrowserStore((s) => s.systemAssetsError);
    const {
        setSelectedNode, setPicked, createFolder, renameNode, moveNodes, uploadSounds,
        loadAudioManifest, loadSystemAssets, loadStorageQuota, loadUserAssets, changeMember
    } = useFileBrowserStore.getState();

    useEffect(() => {
        if (!manifestLoaded) loadAudioManifest();
    }, [manifestLoaded, loadAudioManifest]);

    const member = useAuthStore((s) => (s.isAuthenticated && !s.isGuest ? s.user?.id ?? 'member' : null));
    const loadedFor = useRef(undefined); // once for each member, also in StrictMode
    useEffect(() => {
        if (loadedFor.current === member) return;
        loadedFor.current = member;
        loadSystemAssets();
        if (useFileBrowserStore.getState().member !== member) changeMember(member); // also while the library was closed
        if (member) {
            loadStorageQuota();
            loadUserAssets();
        }
    }, [member, loadSystemAssets, loadStorageQuota, loadUserAssets, changeMember]);

    const again = (error, load) => () => {
        useFileBrowserStore.setState({ [error]: null });
        load();
    };

    const [contextMenu, setContextMenu] = useState(null);
    const [isDragOver, setIsDragOver] = useState(false);
    const [dropNode, setDropNode] = useState(null); // the folder below a file that is held over the library
    const [renamingId, setRenamingId] = useState(null);
    const [deleting, setDeleting] = useState(null); // the nodes that were asked for
    const [isCreating, setIsCreating] = useState(false);
    const fileInputRef = useRef(null);
    const folderInputRef = useRef(null);

    const filteredChildren = useMemo(
        () => filterTreeNodes(fileTree.children || [], query),
        [fileTree.children, query]
    );
    const rows = useMemo(() => rowsOf(filteredChildren, closed), [filteredChildren, closed]);
    const rowsRef = useRef(rows);
    rowsRef.current = rows;

    // A search looks into closed folders too; they are closed again after it
    useEffect(() => {
        useFileBrowserStore.setState({ closedInSearch: query ? new Set() : null });
        return () => useFileBrowserStore.setState({ closedInSearch: null });
    }, [query]);

    // Nothing stays chosen that is not on screen any more: it would be deleted along with the others
    useEffect(() => {
        const { picked } = useFileBrowserStore.getState();
        const shown = new Set(rows.map((node) => node.id));
        const left = [...picked].filter((id) => shown.has(id));
        if (left.length < picked.size) setPicked(left);
    }, [rows, setPicked]);

    /** The member's own among the chosen ones, in the order they are on screen */
    const chosen = () => {
        const { picked } = useFileBrowserStore.getState();
        return rowsRef.current.filter((node) => picked.has(node.id) && isOwn(node));
    };

    const handleNodeClick = useCallback((node, e) => {
        const { picked, selectedNode: last } = useFileBrowserStore.getState();
        if (isOwn(node) && e?.shiftKey && last) {
            const ids = rowsRef.current.filter((row) => isOwn(row) || row.id === last.id).map((row) => row.id);
            const [from, to] = [ids.indexOf(last.id), ids.indexOf(node.id)];
            if (from >= 0) {
                setPicked(ids.slice(Math.min(from, to), Math.max(from, to) + 1)); // the other end stays where it is
                return;
            }
        }
        if (isOwn(node) && (e?.ctrlKey || e?.metaKey)) {
            const more = new Set(picked);
            if (!more.delete(node.id)) more.add(node.id);
            if (more.has(node.id)) useFileBrowserStore.setState({ selectedNode: node });
            setPicked(more);
            return;
        }
        setSelectedNode(node);
    }, [setPicked, setSelectedNode]);

    const handleContextMenu = useCallback((event, node) => {
        event.preventDefault();
        event.stopPropagation();
        if (!useFileBrowserStore.getState().picked.has(node.id)) setSelectedNode(node);
        setContextMenu({ x: event.clientX, y: event.clientY, node });
    }, [setSelectedNode]);

    /** Where the buttons put something new: into the chosen folder, or next to the chosen sound */
    const placeForNew = () => {
        const { selectedNode: node, arrived } = useFileBrowserStore.getState();
        if (!node || !rows.some((row) => row.id === node.id)) return null;
        const into = arrived === node.id ? null : uploadTarget(node); // else a second pack would end up in the first one
        return into ?? node.parentFolderId ?? null;
    };
    const nameOfPlace = (id) => (id && findNode(fileTree, id)?.name) || t('browser.mySamples');

    const handleFiles = (read) => (event) => {
        const files = [...event.target.files];
        event.target.value = null; // the same file can be picked again
        if (files.length) uploadSounds(() => read(files), placeForNew());
    };

    const handleNewFolder = async (parentId) => {
        setIsCreating(true);
        setSearchQuery(''); // it would not match
        const id = await createFolder(parentId);
        setIsCreating(false);
        if (!id) return;
        setSelectedNode(findNode(useFileBrowserStore.getState().fileTree, id));
        setRenamingId(id);
    };

    const handleRenamed = useCallback((node, name) => {
        setRenamingId(null);
        if (name) renameNode(node.id, name);
    }, [renameNode]);

    // --- Files from the computer ---
    const handleDragOver = (e) => {
        if (isFromLibrary(e)) return;
        e.preventDefault(); // else the browser does not allow the drop
        setDropNode(null);
    };

    const handleDragEnter = (e) => {
        if (isFromLibrary(e)) return;
        e.preventDefault();
        setIsDragOver(true);
    };

    const handleDragLeave = (e) => {
        e.preventDefault();
        if (e.currentTarget.contains(e.relatedTarget)) return;
        setIsDragOver(false);
    };

    const handleDropFiles = useCallback((transfer, node) => uploadSounds(fromDrop(transfer), uploadTarget(node)), [uploadSounds]);

    const handleDrop = (e) => {
        e.preventDefault();
        if (!isFromLibrary(e)) uploadSounds(fromDrop(e.dataTransfer)); // in no folder, as the hint says
    };

    const moveOption = (nodes) => {
        const parents = new Set(nodes.map((node) => node.parentFolderId));
        const isElsewhere = (id) => parents.size > 1 || !parents.has(id);
        const targets = [
            ...(isElsewhere(null) ? [{ id: null, name: t('browser.root') }] : []),
            ...ownFolders(fileTree, new Set(nodes.map((node) => node.id))).filter((folder) => isElsewhere(folder.id)),
        ];
        if (!targets.length) return [];
        return [{
            label: nodes.length > 1 ? t('browser.moveSelected', { n: nodes.length }) : t('browser.move'),
            children: targets.map(({ id, name }) => ({ label: name, action: () => moveNodes(nodes.map((node) => node.id), id) })),
        }];
    };

    const getContextMenuOptions = () => {
        if (!contextMenu?.node) return [];
        const { node } = contextMenu;
        const many = chosen();
        if (many.length > 1) {
            return [...moveOption(many), { label: t('browser.deleteSelected', { n: many.length }), action: () => setDeleting(many) }];
        }

        const options = [];
        if (node.id === 'folder-user-samples' || uploadTarget(node)) {
            options.push({ label: t('browser.newFolder'), action: () => handleNewFolder(uploadTarget(node)) });
            options.push({ label: t('browser.upload'), action: () => fileInputRef.current?.click() });
            options.push({ label: t('browser.uploadFolder'), action: () => folderInputRef.current?.click() });
        }
        if (isOwn(node)) {
            if (options.length) options.push({ type: 'separator' });
            options.push(...moveOption([node]));
            options.push({ label: t('browser.rename'), action: () => setRenamingId(node.id) });
            options.push({ label: t('browser.delete'), action: () => setDeleting([node]) });
        }
        return options;
    };

    const limit = t('browser.uploadLimits', { size: formatBytes(MAX_SOUND_SIZE, locale) });

    return (
        <aside
            className={`file-browser ${isDragOver ? 'file-browser--drag-over' : ''}`}
            onDragEnter={handleDragEnter}
            onDragLeave={handleDragLeave}
            onDragOver={handleDragOver}
            onDropCapture={() => setIsDragOver(false)} // also when a folder in the tree takes the drop
            onDrop={handleDrop}
            style={{ width: '100%', height: '100%' }}
        >
            <header className="file-browser__header">
                <div className="file-browser__header-top">
                    <h2 className="file-browser__title">{t('browser.title')}</h2>
                    <div className="file-browser__actions">
                        <button
                            type="button"
                            disabled={isCreating}
                            onClick={() => handleNewFolder(placeForNew())}
                            title={t('browser.newFolder')}
                            aria-label={t('browser.newFolder')}
                            className="file-browser__action-btn"
                        >
                            <FolderPlus size={14} />
                        </button>
                        <button
                            type="button"
                            onClick={() => folderInputRef.current?.click()}
                            title={`${t('browser.uploadFolder')}. ${limit}`}
                            aria-label={t('browser.uploadFolder')}
                            className="file-browser__action-btn file-browser__action-btn--upload"
                        >
                            <FolderUp size={14} />
                        </button>
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            title={`${t('browser.upload')}. ${limit}`}
                            aria-label={t('browser.upload')}
                            className="file-browser__action-btn file-browser__action-btn--upload"
                        >
                            <Upload size={14} />
                        </button>
                        <input
                            type="file"
                            multiple
                            ref={fileInputRef}
                            className="file-browser__upload-input"
                            data-pick="files"
                            onChange={handleFiles(fromFiles)}
                            accept={PACK_ACCEPT}
                        />
                        <input
                            type="file"
                            webkitdirectory=""
                            ref={folderInputRef}
                            className="file-browser__upload-input"
                            data-pick="folder"
                            onChange={handleFiles(fromFolder)}
                        />
                    </div>
                </div>

                <div className="file-browser__search">
                    <Search size={13} className="file-browser__search-icon" />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder={t('browser.search')}
                        className="file-browser__search-input"
                    />
                    {searchQuery && (
                        <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            className="file-browser__search-clear"
                            title={t('browser.clearSearch')}
                            aria-label={t('browser.clearSearch')}
                        >
                            <X size={12} />
                        </button>
                    )}
                </div>

                {quota && <StorageMeter label={t('storage.sounds')} used={quota.used_bytes} limit={quota.quota_bytes} />}
            </header>

            <div className="file-browser__tree-container">
                {userAssetsError && (
                    <Problem text={t('browser.loadFailed', { reason: userAssetsError })}
                        onRetry={again('userAssetsError', () => { loadUserAssets(); loadStorageQuota(); })} />
                )}
                {member && !userAssetsLoaded && !userAssetsError && <p className="file-browser__note" role="status">{t('browser.loading')}</p>}
                {systemAssetsError && (
                    <Problem text={t('browser.libraryFailed', { reason: systemAssetsError })} onRetry={again('systemAssetsError', loadSystemAssets)} />
                )}
                {filteredChildren.length === 0 && query && <p className="file-browser__note">{t('browser.noMatches')}</p>}
                {filteredChildren.map(node => (
                    <FileTreeNode
                        key={node.id}
                        node={node}
                        onContextMenu={handleContextMenu}
                        onNodeClick={handleNodeClick}
                        renamingId={renamingId}
                        onRenamed={handleRenamed}
                        onDropFiles={handleDropFiles}
                        onDragTarget={setDropNode}
                    />
                ))}
            </div>

            {isDragOver && (
                <div className="file-browser__drop-hint">
                    <strong>{t('browser.dropInto', { name: nameOfPlace(dropNode && uploadTarget(dropNode)) })}</strong>
                    <span>{t('browser.dropHint')} {limit}</span>
                </div>
            )}

            <UploadCards />

            <div className="file-browser__preview">
                <FileBrowserPreview fileNode={selectedNode} />
            </div>

            {deleting && <DeleteSounds nodes={deleting} onClose={() => setDeleting(null)} />}

            {contextMenu && (
                <ChannelContextMenu
                    x={contextMenu.x}
                    y={contextMenu.y}
                    options={getContextMenuOptions()}
                    onClose={() => setContextMenu(null)}
                />
            )}
        </aside>
    );
}
