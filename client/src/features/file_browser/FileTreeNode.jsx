import React, { memo, useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { BrandIcon } from '@/components/icons/BrandIcons';
import { InstrumentIcon } from '@/components/icons/InstrumentIcons';
import { nameFromFile } from '@/config/instrumentNames';
import { closedFolders, isOwn, uploadTarget, useFileBrowserStore } from '@/store/useFileBrowserStore';
import { useLocale } from '@/store/useLocaleStore';
import { prepareSound, useSoundPreviewStore } from '@/store/useSoundPreviewStore';
import { FILE_SYSTEM_TYPES } from '@/config/constants';
import { CURSORS } from '@/lib/ui/cursorSystem';
import { FOLDER, SOUND, isFromLibrary } from './libraryDrag';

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
                if (e.nativeEvent.isComposing) return;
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
        e.dataTransfer.effectAllowed = 'copy'; // the channel rack copies
        if (node.type === FILE_SYSTEM_TYPES.FOLDER) {
            e.dataTransfer.setData(FOLDER, JSON.stringify({ nodeId: node.id }));
            return;
        }
        const { name, url, assetId, readOnly } = node;
        e.dataTransfer.setData(SOUND, JSON.stringify({ nodeId: node.id, nodeType: node.type, name, url, assetId, readOnly }));
        e.dataTransfer.setData('text/plain', JSON.stringify({ name, url, assetId, readOnly })); // what the channel rack reads
    };

    const handleDragEnd = () => {
        setIsDragging(false);
    };

    // Every sound, for the channel rack; folders only to be moved. Not while the name is being edited
    const isDraggable = !locked && (node.type === FILE_SYSTEM_TYPES.FILE || isOwn(node));

    return (
        <div
            onContextMenu={(e) => onContextMenu(e, node)}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            draggable={isDraggable}
            style={{ opacity: isDragging ? 0.5 : 1, cursor: isDraggable ? CURSORS.grab : CURSORS.default }}
        >
            {children}
        </div>
    );
};

/** @param {(node, event) => void} onNodeClick the event tells by its keys whether more than this one is chosen */
export const FileTreeNode = memo(function FileTreeNode({ node, onContextMenu, onNodeClick, renamingId, onRenamed, onDropFiles, onDragTarget }) {
    const { t } = useLocale();
    const isOpen = useFileBrowserStore((state) => !closedFolders(state).has(node.id));
    const isBusy = useFileBrowserStore((state) => state.busy.has(node.id));
    const [isDragOver, setIsDragOver] = useState(false);
    // Two sounds of the factory library can share an id, so the address counts too
    const isSelected = useFileBrowserStore(({ picked, selectedNode }) =>
        picked.has(node.id) && (selectedNode?.id !== node.id || selectedNode.url === node.url));

    const isRenaming = renamingId === node.id;
    const isSound = node.type === FILE_SYSTEM_TYPES.FILE && Boolean(node.url);
    const listening = useSoundPreviewStore((state) => (isSound && state.url === node.url ? state.status : null));

    /** Ctrl and Shift choose among the member's own; on a sound of DAWG, Ctrl plays all of it */
    const choosesMore = (e) => isOwn(node) && (e.shiftKey || e.ctrlKey || e.metaKey);
    const isOneOfMany = () => {
        const { picked } = useFileBrowserStore.getState();
        return picked.size > 1 && picked.has(node.id);
    };

    // On the press, not on the click: it is heard at once, and also when the hand moves a little
    const handlePress = (e) => {
        if (!isSound || isRenaming || e.button !== 0) return;
        if (choosesMore(e)) {
            e.preventDefault(); // Shift would mark the text in between
            onNodeClick(node, e);
            return;
        }
        if (!isOneOfMany()) onNodeClick(node, e); // else they may all be about to be dragged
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
        if (isSound && !isOneOfMany()) return; // see handlePress
        if (isSound && choosesMore(e)) return;
        onNodeClick(node, e);
        if (node.type === FILE_SYSTEM_TYPES.FOLDER && !choosesMore(e)) useFileBrowserStore.getState().toggleFolder(node.id);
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
        if (!isFromLibrary(e)) onDragTarget?.(node);
    };

    const handleDragLeave = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!e.currentTarget.contains(e.relatedTarget)) {
            setIsDragOver(false);
        }
    };

    const handleDrop = (e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(false);
        if (!isFromLibrary(e)) {
            onDropFiles(e.dataTransfer, node);
            return;
        }
        const { nodeId } = JSON.parse(e.dataTransfer.getData(FOLDER) || e.dataTransfer.getData(SOUND));
        const { picked, moveNodes } = useFileBrowserStore.getState();
        moveNodes(picked.has(nodeId) ? [...picked] : [nodeId], uploadTarget(node));
    };

    const isFolder = node.type === FILE_SYSTEM_TYPES.FOLDER;
    const isFile = node.type === FILE_SYSTEM_TYPES.FILE;

    // The member's own folders, and "My Sounds" for what is in none of them
    const canAcceptDrop = isFolder && (node.id === 'folder-user-samples' || Boolean(uploadTarget(node)));

    const nodeClasses = `file-node ${isSelected ? 'file-node--selected' : ''} ${isDragOver ? 'file-node--drag-over' : ''} ${canAcceptDrop ? 'file-node--drop-zone' : ''} ${isBusy ? 'file-node--busy' : ''}`;
    const togglerClasses = `file-node__toggler ${isOpen ? 'file-node__toggler--open' : ''}`;
    const iconClass = isFolder ? 'file-node__icon--folder' : 'file-node__icon--file';

    const nodeContent = (
        <div
            ref={rowRef}
            className={nodeClasses}
            aria-busy={isBusy || undefined}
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

    const row = <DraggableFileNode node={node} onContextMenu={onContextMenu} locked={isRenaming}>{nodeContent}</DraggableFileNode>;
    if (!isFolder) return row;
    return (
        <div>
            {row}
            {isOpen && node.children && (
                <div className="file-node__children">
                    {node.children.map(child => (
                        <FileTreeNode
                            key={child.id}
                            node={child}
                            onContextMenu={onContextMenu}
                            onNodeClick={onNodeClick}
                            renamingId={renamingId}
                            onRenamed={onRenamed}
                            onDropFiles={onDropFiles}
                            onDragTarget={onDragTarget}
                        />
                    ))}
                </div>
            )}
        </div>
    );
});
