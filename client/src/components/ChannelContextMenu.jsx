import React, { useEffect, useRef, useState } from 'react';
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

const MenuItem = ({ option, onClose }) => {
    const [isSubMenuOpen, setIsSubMenuOpen] = useState(false);
    const [isHovered, setIsHovered] = useState(false);

    const handleMouseEnter = () => {
        setIsHovered(true);
        if (option.children) setIsSubMenuOpen(true);
    };
    const handleMouseLeave = () => {
        setIsHovered(false);
        if (option.children) setIsSubMenuOpen(false);
    };

    if (option.type === 'separator') {
        return <div className="my-1" style={{ height: '1px', backgroundColor: 'var(--zenith-border-subtle)' }} />;
    }

    const isDisabled = !option.action && !!option.children;

    return (
        <li onMouseEnter={handleMouseEnter} onMouseLeave={handleMouseLeave} className="relative">
            <button
              onClick={() => {
                if (option.action) {
                    option.action();
                    onClose();
                }
              }}
              disabled={isDisabled}
              className="w-full flex items-center justify-between text-left px-3 py-1.5 text-sm transition-colors"
              style={{
                borderRadius: 'var(--zenith-radius-sm)',
                backgroundColor: isHovered && !isDisabled ? 'rgba(var(--zenith-accent-cool-rgb), 0.18)' : 'transparent',
                color: isDisabled
                  ? 'var(--zenith-text-tertiary)'
                  : isHovered
                    ? 'var(--zenith-accent-cool)'
                    : 'var(--zenith-text-primary)',
              }}
            >
              <div className="flex items-center gap-2">
                <div style={{ width: 16 }}>
                    {option.isActive && <Check size={16} style={{ color: 'var(--zenith-accent-cool)' }} />}
                </div>
                <span>{option.label}</span>
              </div>
              {option.children && <ChevronRight size={16} style={{ color: 'var(--zenith-text-tertiary)' }} />}
            </button>

            {isSubMenuOpen && option.children && (
                <ul className="absolute left-full -top-1 w-48 p-1" style={menuPanelStyle}>
                    {option.children.map((childOption, index) => (
                        <MenuItem key={generateUniqueKey(childOption, index)} option={childOption} onClose={onClose} />
                    ))}
                </ul>
            )}
        </li>
    );
};

function ChannelContextMenu({ x, y, onClose, options }) {
  const menuRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [onClose]);

  const menuContent = (
    <div
      ref={menuRef}
      className="fixed z-[100] p-1 min-w-[180px]"
      style={{ ...menuPanelStyle, top: y, left: x }}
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
