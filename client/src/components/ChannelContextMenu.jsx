import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { Check, ChevronRight } from 'lucide-react';

const generateUniqueKey = (option, index) => {
    if (option.type === 'separator') {
        return `separator-${index}`;
    }
    if (typeof option.label === 'string') {
        return option.label;
    }
    if (React.isValidElement(option.label) && option.label.props?.style?.backgroundColor) {
        return `color-${option.label.props.style.backgroundColor}`;
    }
    return `menu-item-${index}`;
};

const menuPanelStyle = {
    backgroundColor: 'var(--zenith-bg-secondary)',
    border: '1px solid var(--zenith-border-strong)',
    borderRadius: 'var(--zenith-radius-md)',
    boxShadow: 'var(--zenith-shadow-xl)',
    color: 'var(--zenith-text-primary)',
    fontFamily: 'var(--zenith-font-primary)',
};

const EDGE = 8;

/** Moves a menu that would run out of the window back inside. A submenu with no room on the right opens on the left. */
const useInsideWindow = (ref, sideOf) => {
    const [style, setStyle] = useState({});
    useLayoutEffect(() => {
        const box = ref.current?.getBoundingClientRect();
        if (!box) return;
        const up = Math.min(Math.max(0, box.bottom + EDGE - window.innerHeight), Math.max(0, box.top - EDGE));
        const out = box.right + EDGE - window.innerWidth;
        // On a phone neither side has room: it then covers its parent rather than leave the window
        const left = out <= 0 ? 0 : Math.min(sideOf ? box.width + sideOf(ref.current) : out, Math.max(out, box.left - EDGE));
        if (up || left) setStyle({ transform: `translate(${-left}px, ${-up}px)` });
    }, [ref, sideOf]);
    return style;
};

const parentWidth = (submenu) => submenu.parentElement.getBoundingClientRect().width;

const SubMenu = ({ options, onClose }) => {
    const ref = useRef(null);
    const inside = useInsideWindow(ref, parentWidth);
    // A long list scrolls, unless it opens further menus: those would be cut off
    const scrolls = options.every((option) => !option.children) && { maxHeight: `calc(100vh - ${2 * EDGE}px)`, overflowY: 'auto' };
    return (
        <ul ref={ref} className="absolute left-full -top-1 min-w-[12rem] w-max p-1 z-10" style={{ ...menuPanelStyle, ...scrolls, ...inside }}>
            {options.map((option, index) => (
                <MenuItem key={generateUniqueKey(option, index)} option={option} onClose={onClose} />
            ))}
        </ul>
    );
};

const MenuItem = ({ option, onClose }) => {
    const [isSubMenuOpen, setIsSubMenuOpen] = useState(false);
    const [isHovered, setIsHovered] = useState(false);
    const byFinger = useRef(false);

    const handleMouseEnter = () => {
        setIsHovered(true);
        if (option.children && !option.disabled) setIsSubMenuOpen(true);
    };
    const handleMouseLeave = () => {
        if (byFinger.current) return; // the browser can say so after a tap, wherever the mouse was last
        setIsHovered(false);
        if (option.children) setIsSubMenuOpen(false);
    };

    if (option.type === 'separator') {
        return <div className="my-1" style={{ height: '1px', backgroundColor: 'var(--zenith-border-subtle)' }} />;
    }

    return (
        <li onMouseEnter={handleMouseEnter} onMouseLeave={handleMouseLeave} onPointerDown={(e) => { byFinger.current = e.pointerType !== 'mouse'; }} className="relative">
            <button
              disabled={option.disabled}
              onClick={() => {
                if (option.action) {
                    option.action();
                    onClose();
                } else if (option.children) setIsSubMenuOpen(true);
              }}
              className="w-full flex items-center justify-between text-left px-3 py-1.5 text-sm transition-colors"
              style={{
                borderRadius: 'var(--zenith-radius-sm)',
                opacity: option.disabled ? 0.4 : 1,
                backgroundColor: isHovered && !option.disabled ? 'rgba(var(--zenith-accent-cool-rgb), 0.18)' : 'transparent',
                color: isHovered && !option.disabled ? 'var(--zenith-accent-cool)' : 'var(--zenith-text-primary)',
              }}
            >
              <div className="flex items-center gap-2">
                <div style={{ width: 16 }}>
                    {option.isActive && <Check size={16} style={{ color: 'var(--zenith-accent-cool)' }} />}
                </div>
                <span>{option.label}</span>
              </div>
              {option.shortcut && <span className="ml-6 text-xs" style={{ color: 'var(--zenith-text-tertiary)' }}>{option.shortcut}</span>}
              {option.children && <ChevronRight size={16} style={{ color: 'var(--zenith-text-tertiary)' }} />}
            </button>

            {isSubMenuOpen && option.children && (
                <SubMenu options={option.children} onClose={onClose} />
            )}
        </li>
    );
};

function ChannelContextMenu({ x, y, onClose, options }) {
  const menuRef = useRef(null);
  const inside = useInsideWindow(menuRef);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [onClose]);

  if (!options.length) return null; // locked library files have nothing to offer

  const menuContent = (
    <div
      ref={menuRef}
      className="fixed z-[100] p-1 min-w-[180px]"
      style={{ ...menuPanelStyle, top: y, left: x, ...inside }}
    >
      <ul>
        {options.map((option, index) => (
          <MenuItem key={generateUniqueKey(option, index)} option={option} onClose={onClose} />
        ))}
      </ul>
    </div>
  );

  return ReactDOM.createPortal(menuContent, document.body);
}

export default ChannelContextMenu;
