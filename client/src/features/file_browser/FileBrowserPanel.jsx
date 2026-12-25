import React, { useRef, useState, useEffect, useMemo } from 'react';
import { FolderPlus, Upload, Loader2, CheckCircle2, XCircle, Search, X } from 'lucide-react';
import { FileTreeNode } from './FileTreeNode';
import ChannelContextMenu from '@/components/ChannelContextMenu';
import { FileBrowserPreview } from './FileBrowserPreview';
import ConfirmationModal from '@/components/common/ConfirmationModal';
import { uploadTarget, useFileBrowserStore } from '@/store/useFileBrowserStore';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { useProjectAudioStore } from '@/store/useProjectAudioStore';
import { SOUND_ACCEPT } from '@/lib/audio/soundFile';
import { useAuthStore } from '@/store/useAuthStore'; // ✅ FIX: Import useAuthStore to react to login changes
import { translate, useLocale } from '@/store/useLocaleStore';
import { FILE_SYSTEM_TYPES } from '@/config/constants';
import { apiClient } from '@/services/api';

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

/** The member's folders with their place: "Vocals / Takes" */
function ownFolders(node, path = []) {
    return (node.children || []).flatMap((child) => {
        if (!uploadTarget(child)) return [];
        const here = [...path, child.name];
        return [{ id: child.id, name: here.join(' / ') }, ...ownFolders(child, here)];
    });
}

// Helper function to format bytes
function formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i];
}

export default function FileBrowserPanel({ onRequestClose }) {
    const { t } = useLocale();
    const [searchQuery, setSearchQuery] = useState('');
    const {
        fileTree,
        selectedNode,
        setSelectedNode,
        createFolder,
        deleteNode,
        renameNode,
        moveNode,
        uploadFiles,
        loadAudioManifest,
        manifestLoaded,
        loadStorageQuota,
        loadUserAssets,
        uploads,
        quota,
        userAssetsLoaded
    } = useFileBrowserStore();

    // ✅ DYNAMIC: Load audio manifest on mount
    useEffect(() => {
        if (!manifestLoaded) {
            loadAudioManifest();
        }
    }, [manifestLoaded, loadAudioManifest]);

    // ✅ FIX: Get auth state to react to login changes
    const { isAuthenticated, isGuest } = useAuthStore();
    const lastFetchedAuthKeyRef = useRef(null);

    // ✅ FIX: Load storage quota, user assets, and system assets once per auth state (prevents duplicate StrictMode/re-render API calls)
    useEffect(() => {
        const authKey = isAuthenticated && !isGuest ? 'auth' : 'guest';
        if (lastFetchedAuthKeyRef.current === authKey) return;
        lastFetchedAuthKeyRef.current = authKey;

        const loadBackendData = async () => {
            // Load system assets for all users (including guests)
            try {
                const { loadSystemAssets } = useFileBrowserStore.getState();
                await loadSystemAssets();
            } catch (error) {
                console.log('⚠️ Failed to load system assets:', error);
            }

            // Only load user-specific data if authenticated (not guest)
            if (isAuthenticated && !isGuest) {
                try {
                    console.log('🔄 Loading user data after login...');
                    await loadStorageQuota();
                    await loadUserAssets();
                    console.log('✅ User data loaded successfully');
                } catch (error) {
                    // Silently handle backend connection errors
                    console.log('⚠️ Backend not available, continuing in offline mode');
                }
            } else {
                // ✅ FIX: Clear user data when logged out or in guest mode
                useFileBrowserStore.setState({
                    userAssets: [],
                    userAssetsLoaded: false,
                    quota: null
                });
            }
        };
        loadBackendData();
    }, [loadStorageQuota, loadUserAssets, isAuthenticated, isGuest]); // ✅ FIX: Add isAuthenticated and isGuest as dependencies

    const [contextMenu, setContextMenu] = useState(null);
    const [isDragOver, setIsDragOver] = useState(false); // Sürükleme efekti için state
    const [renamingId, setRenamingId] = useState(null);
    const [deleting, setDeleting] = useState(null); // { node, usedIn: titles of projects }
    const fileInputRef = useRef(null);

    const handleContextMenu = (event, node) => {
        event.preventDefault();
        event.stopPropagation();
        setSelectedNode(node);
        setContextMenu({ x: event.clientX, y: event.clientY, node });
    };

    const upload = (files, folder = selectedNode) => uploadFiles(files, uploadTarget(folder));

    const handleFileUpload = (event) => {
        upload([...event.target.files]);
        event.target.value = null; // Aynı dosyayı tekrar yükleyebilmek için
    };

    const triggerFileUpload = () => fileInputRef.current?.click();

    // The server's answer is on screen when one of these fails; the tree then keeps the old state
    const handleRenamed = (node, name) => {
        setRenamingId(null);
        if (name) renameNode(node.id, name).catch(() => {});
    };
    const handleMove = (node, folderId) => moveNode(node.id, folderId).catch(() => {});

    const askToDelete = async (node) => {
        let usedIn = [];
        if (node.type === FILE_SYSTEM_TYPES.FILE) {
            const saved = await apiClient.getAssetUsage(node.id).catch(() => null);
            usedIn = saved?.projects.map((project) => project.title) ?? [];
            const inStudio = [...useInstrumentsStore.getState().instruments, ...useProjectAudioStore.getState().samples];
            if (!usedIn.length && inStudio.some((item) => item.url?.includes(node.id))) usedIn = [t('browser.openProject')];
        }
        setDeleting({ node, usedIn });
    };

    // --- Sürükle-Bırak Fonksiyonları ---
    const handleDragOver = (e) => {
        // Only allow drop if it's an external file (not from file browser)
        const isInternalDrag = e.dataTransfer.types.includes('application/x-dawg-file-node');
        if (!isInternalDrag) {
            e.preventDefault(); // Bırakma işlemine izin vermek için gerekli
        }
    };

    const handleDragEnter = (e) => {
        // Only show upload area for external files (not from file browser)
        const isInternalDrag = e.dataTransfer.types.includes('application/x-dawg-file-node');
        if (!isInternalDrag) {
            e.preventDefault();
            setIsDragOver(true);
        }
    };

    const handleDragLeave = (e) => {
        e.preventDefault();
        // Child elementler üzerinde gezerken titremeyi önle
        if (e.currentTarget.contains(e.relatedTarget)) return;
        setIsDragOver(false);
    };

    const handleDrop = (e) => {
        e.preventDefault();

        // Only handle external file drops (not internal file browser drags)
        const isInternalDrag = e.dataTransfer.types.includes('application/x-dawg-file-node');
        if (!isInternalDrag) {
            if (e.dataTransfer.files.length) upload(e.dataTransfer.files);
        }
    };

    const getContextMenuOptions = () => {
        if (!contextMenu?.node) return [];
        const { node } = contextMenu;
        let options = [];

        // ✅ DYNAMIC: Check if node is part of DAWG Library (read-only)
        const isDAWGLibrary = node.id === 'folder-dawg-library' ||
            node.id?.startsWith('folder-dawg-') ||
            (node.id?.startsWith('file-') && node.readOnly === true);

        const isOwn = !node.readOnly && Boolean(node.assetId || uploadTarget(node));

        if (node.type === 'folder' && !isDAWGLibrary && !node.readOnly) {
            options.push({
                label: t('browser.newFolder'),
                action: () => createFolder(uploadTarget(node) || 'root').catch(() => {})
            });
            options.push({ label: t('browser.upload'), action: triggerFileUpload });
        }

        if (isOwn) {
            if (options.length) options.push({ type: 'separator' });
            if (node.type === FILE_SYSTEM_TYPES.FILE) {
                const targets = [
                    ...(node.parentFolderId ? [{ id: 'root', name: t('browser.root') }] : []),
                    ...ownFolders(fileTree).filter((folder) => folder.id !== node.parentFolderId),
                ];
                if (targets.length) {
                    options.push({
                        label: t('browser.move'),
                        children: targets.map(({ id, name }) => ({ label: name, action: () => handleMove(node, id) })),
                    });
                }
            }
            options.push({ label: t('browser.rename'), action: () => setRenamingId(node.id) });
            options.push({ label: t('browser.delete'), action: () => askToDelete(node) });
        }
        return options;
    };

    const filteredChildren = useMemo(
        () => filterTreeNodes(fileTree.children || [], searchQuery.trim()),
        [fileTree.children, searchQuery]
    );

    // Sürükleme durumuna göre dinamik sınıf
    const asideClasses = `file-browser ${isDragOver ? 'file-browser--drag-over' : ''}`;

    return (
        <aside
            className={asideClasses}
            onDragEnter={handleDragEnter}
            onDragLeave={handleDragLeave}
            onDragOver={handleDragOver}
            onDropCapture={() => setIsDragOver(false)} // also when a folder in the tree takes the drop
            onDrop={handleDrop}
            style={{ width: '100%', height: '100%' }}
        >
            {isDragOver && (
                <div className="file-browser__drop-overlay">
                    <Upload size={48} className="text-[var(--zenith-accent-cool)]" />
                    <p className="mt-4 text-lg font-semibold text-[var(--zenith-text-primary)]">{t('browser.dropHint')}</p>
                </div>
            )}
            <header className="file-browser__header">
                <div className="file-browser__header-top">
                    <h2 className="file-browser__title">{t('browser.title')}</h2>
                    <div className="file-browser__actions">
                        <button
                            type="button"
                            onClick={() => createFolder(uploadTarget(selectedNode) || 'root').catch(() => {})}
                            title={t('browser.newFolder')}
                            className="file-browser__action-btn"
                        >
                            <FolderPlus size={14} />
                        </button>
                        <button
                            type="button"
                            onClick={triggerFileUpload}
                            title={t('browser.upload')}
                            className="file-browser__action-btn file-browser__action-btn--upload"
                        >
                            <Upload size={14} />
                        </button>
                        <input
                            type="file"
                            multiple
                            ref={fileInputRef}
                            className="file-browser__upload-input"
                            onChange={handleFileUpload}
                            accept={SOUND_ACCEPT}
                        />
                    </div>
                </div>

                {/* Integrated Search Bar inside the same header block */}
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
                            title="Aramayı temizle"
                        >
                            <X size={12} />
                        </button>
                    )}
                </div>

                {quota && (
                    <div className="file-browser__quota-inline">
                        <div className="file-browser__quota-bar">
                            <div
                                className="file-browser__quota-fill"
                                style={{ width: `${Math.min((quota.used_bytes / quota.quota_bytes) * 100, 100)}%` }}
                            />
                        </div>
                        <span className="file-browser__quota-text">
                            {formatBytes(quota.used_bytes)} / {formatBytes(quota.quota_bytes)}
                        </span>
                    </div>
                )}
            </header>

            <div className="file-browser__tree-container">
                {filteredChildren.length === 0 && searchQuery.trim() ? (
                    <div
                        style={{
                            padding: '24px 12px',
                            textAlign: 'center',
                            fontSize: '13px',
                            color: 'var(--zenith-text-tertiary)',
                        }}
                    >
                        {t('browser.noMatches')}
                    </div>
                ) : (
                    filteredChildren.map(node => (
                        <FileTreeNode
                            key={node.id}
                            node={node}
                            onContextMenu={handleContextMenu}
                            onNodeClick={setSelectedNode}
                            selectedNode={selectedNode}
                            renamingId={renamingId}
                            onRenamed={handleRenamed}
                            onDropFiles={upload}
                        />
                    ))
                )}
            </div>

            {/* Upload Progress Indicator */}
            {uploads.length > 0 && (
                <div className="file-browser__upload-progress">
                    {uploads.some((u) => u.status === 'uploading') && (
                        <div className="file-browser__upload-progress-header">
                            <Upload size={16} />
                            <span>{translate('browser.uploading', { n: uploads.filter((u) => u.status === 'uploading').length })}</span>
                        </div>
                    )}
                    <div className="file-browser__upload-progress-list">
                        {uploads.map((fileState) => (
                            <div key={fileState.key} className={`file-browser__upload-item file-browser__upload-item--${fileState.status}`}>
                                <div className="file-browser__upload-item-icon">
                                    {fileState.status === 'uploading' && <Loader2 size={14} className="spinning" />}
                                    {fileState.status === 'success' && <CheckCircle2 size={14} />}
                                    {fileState.status === 'error' && <XCircle size={14} />}
                                </div>
                                <div className="file-browser__upload-item-content">
                                    <div className="file-browser__upload-item-name">{fileState.name}</div>
                                    {fileState.status === 'uploading' && (
                                        <div className="file-browser__upload-item-progress">
                                            <div
                                                className="file-browser__upload-item-progress-bar"
                                                style={{ width: `${fileState.progress || 0}%` }}
                                            />
                                        </div>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            <div className="file-browser__preview">
                <FileBrowserPreview fileNode={selectedNode} />
            </div>

            <ConfirmationModal
                isOpen={Boolean(deleting)}
                variant="danger"
                title={t('browser.deleteTitle')}
                message={deleting && (
                    <>
                        <p>{translate('browser.deleteText', { name: deleting.node.name })}</p>
                        {deleting.usedIn.length > 0 && <p>{translate('browser.deleteUsed', { names: deleting.usedIn.join(', ') })}</p>}
                    </>
                )}
                confirmText={t('browser.delete')}
                cancelText={t('browser.cancel')}
                onConfirm={() => { deleteNode(deleting.node.id); setDeleting(null); }}
                onCancel={() => setDeleting(null)}
            />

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

