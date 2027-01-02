/** What a drag out of the library carries. Folders are of their own kind: the rack and the arrangement have no use for them. */
export const SOUND = 'application/x-dawg-file-node';
export const FOLDER = 'application/x-dawg-folder';

/** Something of the library itself is dragged, not a file from the computer */
export const isFromLibrary = (e) => e.dataTransfer.types.includes(SOUND) || e.dataTransfer.types.includes(FOLDER);
