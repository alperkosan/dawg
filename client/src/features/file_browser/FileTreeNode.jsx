import React, { useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { BrandIcon } from '@/components/icons/BrandIcons';
import { InstrumentIcon } from '@/components/icons/InstrumentIcons';
import { nameFromFile } from '@/config/instrumentNames';
import { uploadTarget, useFileBrowserStore } from '@/store/useFileBrowserStore';
import { useLocale } from '@/store/useLocaleStore';
import { prepareSound, useSoundPreviewStore } from '@/store/useSoundPreviewStore';
import { DND_TYPES, FILE_SYSTEM_TYPES } from '@/config/constants'; // GÜNCELLENDİ
import { CURSORS } from '@/lib/ui/cursorSystem';

const HOVER_MS = 120; // resting on a sound, not passing over it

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

    const isRenaming = renamingId === node.id;
    const isSound = node.type === FILE_SYSTEM_TYPES.FILE && Boolean(node.url);
    const listening = useSoundPreviewStore((state) => (isSound && state.url === node.url ? state.status : null));
    const moveNode = useFileBrowserStore(state => state.moveNode);

    // On the press, not on the click: it is heard at once, and also when the hand moves a little
    const handlePress = (e) => {
        if (!isSound || isRenaming || e.button !== 0) return;
        onNodeClick(node);
        useSoundPreviewStore.getState().play(node.url, { whole: e.ctrlKey || e.metaKey || e.altKey });
    };

    const hover = useRef(null);
    const handleRest = () => {
        hover.current = setTimeout(() => prepareSound(node.url).catch(() => {}), HOVER_MS);
    };
    const handleLeave = () => clearTimeout(hover.current);
    useEffect(() => () => clearTimeout(hover.current), []);

    const handleNodeClick = (e) => {
        e.stopPropagation();
        if (isSound) return; // see handlePress
        onNodeClick(node);
        if (node.type === FILE_SYSTEM_TYPES.FOLDER) setIsOpen(!isOpen);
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

    const nodeClasses = `file-node ${isSelected ? 'file-node--selected' : ''} ${isDragOver ? 'file-node--drag-over' : ''} ${canAcceptDrop ? 'file-node--drop-zone' : ''}`;
    const togglerClasses = `file-node__toggler ${isOpen ? 'file-node__toggler--open' : ''}`;
    const iconClass = isFolder ? 'file-node__icon--folder' : 'file-node__icon--file';

    const nodeContent = (
        <div
            ref={rowRef}
            className={nodeClasses}
            onMouseDown={handlePress}
            onMouseEnter={isSound ? handleRest : undefined}
            onMouseLeave={isSound ? handleLeave : undefined}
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
                    : listening === 'playing'
                        ? <BrandIcon name="play" size={16} />
                        : <InstrumentIcon of={node.name} size={18} />}
            </div>
            {isRenaming ? <NameField node={node} onDone={(name) => onRenamed(node, name)} /> : <span className="file-node__name" data-playing={listening === 'playing' || undefined} data-loading={listening === 'loading' || undefined} title={node.name}>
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
