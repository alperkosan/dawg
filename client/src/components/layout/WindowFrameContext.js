import { createContext } from 'react';

/** Window buttons for panels that draw their own title bar: { onMinimize, onMaximize, onClose, isMaximized } */
export const WindowFrameContext = createContext(null);
