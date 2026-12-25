import React, { useEffect, useRef, useState } from 'react';
import { useDrag } from 'react-dnd';
import { ChevronRight } from 'lucide-react';
import { BrandIcon } from '@/components/icons/BrandIcons';
import { InstrumentIcon } from '@/components/icons/InstrumentIcons';
import { nameFromFile } from '@/config/instrumentNames';
import { uploadTarget, useFileBrowserStore } from '@/store/useFileBrowserStore';
import { useLocale } from '@/store/useLocaleStore';
import { getMediaPlayer } from '@/lib/media/MediaPlayer';
import { DND_TYPES, FILE_SYSTEM_TYPES } from '@/config/constants'; // GÜNCELLENDİ
import { CURSORS } from '@/lib/ui/cursorSystem';

/** The name as a text field. A file keeps its ending, so only the part before it is edited. */
function NameField({ node, onDone }) {
    const ending = node.type === FILE_SYSTEM_TYPES.FILE ? /\.[^.]+$/.exec(node.name)?.[0] ?? '' : '';
    const [name, setName] = useState(node.name.slice(0, node.name.length - ending.length));
    const done = useRef(false);
    const close = (save) => {
        if (done.current) return; // Enter and Escape also take the focus away
        done.current = true;
        onDone(save && name.trim() ? name.trim() + ending : null);
    };
    return (
        <input
            className="file-node__rename"
            aria-label={node.name}
            autoFocus
            maxLength={255 - ending.length}
            value={name}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setName(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onBlur={() => close(true)}
            onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') close(true);
                if (e.key === 'Escape') close(false);
            }}
        />
    );
}

const DraggableFileNode = ({ node, onContextMenu, locked, children }) => {
    const [isDragging, setIsDragging] = React.useState(false);

    // Use native HTML5 drag for compatibility with both React DND and native drop zones
    const handleDragStart = (e) => {
        setIsDragging(true);
        e.dataTransfer.effectAllowed = 'copy'; // ✅ FIX: Use 'copy' for dragging to channel rack (read-only files can be copied)
        e.dataTransfer.setData('application/x-dawg-file-node', JSON.stringify({
            nodeId: node.id,
            nodeType: node.type,
            name: node.name,
            url: node.url,
            assetId: node.assetId, // ✅ Include assetId for system assets
            readOnly: node.readOnly // ✅ Include readOnly flag
        }));
        // Also set text/plain for backward compatibility (channel rack uses this)
        e.dataTransfer.setData('text/plain', JSON.stringify({
            name: node.name,
            url: node.url,
            assetId: node.assetId, // ✅ Include assetId for system assets
            readOnly: node.readOnly // ✅ Include readOnly flag
        }));
    };

    const handleDragEnd = () => {
        setIsDragging(false);
    };

    // ✅ FIX: Allow dragging all files (including system assets) to channel rack
    // readOnly only prevents moving files within file browser, not dragging to channel rack
    const isDraggable = node.type === FILE_SYSTEM_TYPES.FILE && !locked; // not while its name is being edited

    return (
        <div
            onContextMenu={(e) => onContextMenu(e, node)}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            draggable={isDraggable} // ✅ FIX: Allow dragging all files (system assets too)
            style={{ opacity: isDragging ? 0.5 : 1, cursor: isDraggable ? CURSORS.grab : CURSORS.default }}
        >
            {children}
        </div>
    );
};

export function FileTreeNode({ node, onContextMenu, onNodeClick, selectedNode, renamingId, onRenamed, onDropFiles, depth = 0 }) {
    const { t } = useLocale();
    const [isOpen, setIsOpen] = useState(true);
    const [isDragOver, setIsDragOver] = useState(false);
    const isSelected = Boolean(
        selectedNode &&
        selectedNode.id === node.id &&
        (!node.url || selectedNode.url === node.url)
    );

    // ✅ FIX: Use MediaPlayer for consistent playback state
    const [isPlayingNode, setIsPlayingNode] = React.useState(false);
    const [isLoadingNode, setIsLoadingNode] = React.useState(false);
    const moveNode = useFileBrowserStore(state => state.moveNode);

    // Subscribe to MediaPlayer events for this node's URL
    React.useEffect(() => {
      if (node.type !== FILE_SYSTEM_TYPES.FILE || !node.url) {
        return;
      }

      const mediaPlayer = getMediaPlayer();

      const unsubscribe = mediaPlayer.subscribe(node.url, (event, data) => {
        switch (event) {
          case 'play':
            setIsPlayingNode(true);
            setIsLoadingNode(false);
            break;
          case 'pause':
          case 'ended':
            setIsPlayingNode(false);
            break;
          case 'loadstart':
            setIsLoadingNode(true);
            break;
          case 'loadedmetadata':
          case 'error':
            setIsLoadingNode(false);
            break;
        }
      });

      // Check initial state
      const state = mediaPlayer.getState();
      setIsPlayingNode(state.isPlaying && state.url === node.url);
      setIsLoadingNode(state.isLoading && state.url === node.url);

      return unsubscribe;
    }, [node.url, node.type]);

    const handleNodeClick = async (e) => {
        e.stopPropagation();
        onNodeClick(node);
        if (node.type === FILE_SYSTEM_TYPES.FOLDER) { // GÜNCELLENDİ
            setIsOpen(!isOpen);
        } else if (node.type === FILE_SYSTEM_TYPES.FILE) { // GÜNCELLENDİ
            // Use MediaPlayer for consistent playback
            const mediaPlayer = getMediaPlayer();
            try {
                await mediaPlayer.toggle(node.url);
            } catch (err) {
                console.error('Failed to play preview:', err);
            }
        }
    };

    // A sound that was just uploaded or picked elsewhere comes into view
    const rowRef = useRef(null);
    useEffect(() => {
        if (isSelected) rowRef.current?.scrollIntoView?.({ block: 'nearest' });
    }, [isSelected]);

    const handleDragOver = (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy'; // must match what the drag allows, else the browser never drops
        setIsDragOver(true);
    };

    const handleDragLeave = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!e.currentTarget.contains(e.relatedTarget)) {
            setIsDragOver(false);
        }
    };

    // ✅ NEW: Handle drop
    const handleDrop = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(false);

        if (e.dataTransfer.files.length) {
            onDropFiles(e.dataTransfer.files, node);
            return;
        }

        try {
            const dragData = e.dataTransfer.getData('application/x-dawg-file-node');
            if (!dragData) return;

            const draggedNode = JSON.parse(dragData);

            // Don't allow dropping on itself
            if (draggedNode.nodeId === node.id) return;

            await moveNode(draggedNode.nodeId, uploadTarget(node) || 'root');
        } catch (error) {
            console.error('Failed to move file:', error);
        }
    };

    const isFolder = node.type === FILE_SYSTEM_TYPES.FOLDER; // GÜNCELLENDİ
    const isFile = node.type === FILE_SYSTEM_TYPES.FILE; // GÜNCELLENDİ

    // The member's own folders, and "My Sounds" for what is in none of them
    const canAcceptDrop = isFolder && (node.id === 'folder-user-samples' || Boolean(uploadTarget(node)));
    const isRenaming = renamingId === node.id;

    const nodeClasses = `file-node ${isSelected ? 'file-node--selected' : ''} ${isDragOver ? 'file-node--drag-over' : ''} ${canAcceptDrop ? 'file-node--drop-zone' : ''}`;
    const togglerClasses = `file-node__toggler ${isOpen ? 'file-node__toggler--open' : ''}`;
    const iconClass = isFolder ? 'file-node__icon--folder' : 'file-node__icon--file';

    const nodeContent = (
        <div
            ref={rowRef}
            className={nodeClasses}
            onClick={handleNodeClick}
            onContextMenu={(e) => onContextMenu(e, node)}
            onDragOver={canAcceptDrop ? handleDragOver : undefined}
            onDragLeave={canAcceptDrop ? handleDragLeave : undefined}
            onDrop={canAcceptDrop ? handleDrop : undefined}
        >
            <div className={togglerClasses}>
                {isFolder && <ChevronRight size={16} />}
            </div>
            <div className={`file-node__icon ${iconClass}`}>
                {isFolder
                    ? <BrandIcon name="crate" size={16} />
                    : isPlayingNode
                        ? <BrandIcon name="pause" size={16} />
                        : <InstrumentIcon of={node.name} size={18} />}
            </div>
            {isRenaming ? <NameField node={node} onDone={(name) => onRenamed(node, name)} /> : <span className="file-node__name" data-playing={isPlayingNode || undefined} data-loading={isLoadingNode || undefined} title={node.name}>
                {node.id === 'folder-user-samples' ? t('browser.mySamples') : isFile ? nameFromFile(node.name) : node.name}
            </span>}
        </div>
    );

    if (isFolder) {
        return (
            <div>
                {nodeContent}
                {isOpen && node.children && (
                    <div className="file-node__children">
                        {node.children.map(child => (
                            <FileTreeNode
                                key={child.id}
                                node={child}
                                onContextMenu={onContextMenu}
                                onNodeClick={onNodeClick}
                                selectedNode={selectedNode}
                                renamingId={renamingId}
                                onRenamed={onRenamed}
                                onDropFiles={onDropFiles}
                                depth={depth + 1}
                            />
                        ))}
                    </div>
                )}
            </div>
        );
    }

    return isFile ? <DraggableFileNode node={node} onContextMenu={onContextMenu} locked={isRenaming}>{nodeContent}</DraggableFileNode> : nodeContent;
}
