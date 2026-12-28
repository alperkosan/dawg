import React, { useState, useEffect } from 'react';
import { useLocale } from '@/store/useLocaleStore';
import './ShortcutsPanel.css';

const SHORTCUTS_BY_LOCALE = {
    tr: {
        'Hızlı Araçlar': [
            { keys: ['Tab'], description: 'Son iki temel araç arasında anında geçiş yap (ör. Çiz ↔ Seç)' },
            { keys: ['B', '/', '1'], description: 'Çiz (Paint) — Tıklayıp sürükleyerek nota çiz (basılı tut: geçici)' },
            { keys: ['V', '/', '2'], description: 'Seç (Select) — Notaları seç, taşı, boyutlandır (basılı tut: geçici)' },
            { keys: ['E', '/', '3'], description: 'Silgi (Eraser) — Notaları tıklayıp sürükleyerek sil' },
            { keys: ['G', '/', '4'], description: 'Slide: iki nota arasında portamento kur' },
            { keys: ['C'], description: 'Dilimle (Chopper) — Seçili notaları ritmik parçalara böl' },
            { keys: ['Alt', 'S / A / F / R / L'], description: 'Strum, Arpej, Flam, Rastgele ve Ters Çevir araçlarını aç' },
        ],
        'Nota Düzenleme': [
            { keys: ['Sol Tık & Sürükle'], description: 'Nota çiz veya seçili notaları taşı' },
            { keys: ['Sağ Tık & Sürükle'], description: 'Hızlı nota sil (hangi araçta olursan ol)' },
            { keys: ['Kenardan Sürükle'], description: 'Nota süresini uzat veya kısalt' },
            { keys: ['Shift', 'Tekerlek'], description: 'Üzerindeki veya seçili notanın süresini ayarla' },
            { keys: ['Alt', 'Tekerlek'], description: 'Seçili notaların hızını (velocity) değiştir' },
            { keys: ['Ctrl', 'L'], description: 'Notaları sonraki notaya kadar uzat' },
            { keys: ['Ctrl', 'G'], description: 'Seçili, aynı pitch üzerindeki notaları tek nota yap' },
        ],
        'Seçim & Kopyala': [
            { keys: ['Ctrl', 'A'], description: 'Tüm notaları (veya döngü bölgesindekileri) seç' },
            { keys: ['Ctrl', 'I'], description: 'Seçimi tersine çevir' },
            { keys: ['Ctrl', 'D'], description: 'Seçili notaları çoğalt' },
            { keys: ['Ctrl', 'B'], description: 'Sıralı çoğalt (FL Studio stili)' },
            { keys: ['Shift', 'Sürükle'], description: 'Notaları sürüklerken kopyala' },
            { keys: ['Ctrl', 'C / X / V'], description: 'Kopyala, kes ve yapıştır' },
            { keys: ['Esc'], description: 'Seçimi ve döngü bölgesini temizle' },
        ],
        'Zaman Çizelgesi': [
            { keys: ['Tıkla / Sürükle'], description: 'Çalma imlecini taşı (Shift: ızgaradan bağımsız)' },
            { keys: ['Ctrl', 'Sürükle'], description: 'Döngü kur; döngünün içinden başlarsa onu taşı (Alt da olur)' },
            { keys: ['Kenarından Sürükle'], description: 'Döngüyü uzat veya kısalt' },
            { keys: ['Çift Tık', '/', 'Sağ Tık'], description: 'Döngüde: kaldır. İşarette: adını ve rengini değiştir. Boşta: işaret koy' },
            { keys: ['Shift', 'M'], description: 'Çalma imlecine işaret koy' },
            { keys: ['Alt', '← / →'], description: 'Önceki ya da sonraki işarete git' },
            { keys: ['Home'], description: 'Başa dön (döngü açıksa döngünün başına)' },
        ],
        'Gezinme & Görünüm': [
            { keys: ['Tekerlek'], description: 'Dikey kaydır (pitch/oktav)' },
            { keys: ['Shift', 'Tekerlek'], description: 'Yatay kaydır (zaman çizelgesi)' },
            { keys: ['Ctrl', 'Tekerlek'], description: 'Yatay yakınlaştır / uzaklaştır (zaman ekseni)' },
            { keys: ['Ctrl', 'Alt', 'Tekerlek'], description: 'Dikey yakınlaştır / uzaklaştır (tuş yüksekliği)' },
            { keys: ['Orta Tık Sürükle'], description: 'Tuvali serbestçe kaydır (pan)' },
            { keys: ['Ctrl', 'Shift', 'D'], description: 'Performans (FPS/LOD) göstergesini aç/kapat' },
            { keys: ['?', '/', 'H'], description: 'Bu kısayol penceresini aç/kapat' },
        ],
        'Taşı & Geçmiş': [
            { keys: ['↑ / ↓'], description: 'Seçili notaları yarım ton taşı' },
            { keys: ['← / →'], description: 'Seçili notaları bir ızgara adımı taşı' },
            { keys: ['Shift', '↑ / ↓'], description: 'Bir oktav taşı' },
            { keys: ['Shift', '← / →'], description: 'Bir ölçü taşı' },
            { keys: ['Alt', '↑ / ↓'], description: 'Seçili notaların velocity değerini değiştir (Shift ile ince ayar)' },
            { keys: ['M'], description: 'Seçili notaları sustur / aç (ghost note)' },
            { keys: ['Delete / Backspace'], description: 'Seçili notaları sil' },
            { keys: ['Ctrl', 'Z'], description: 'Geri Al' },
            { keys: ['Ctrl', 'Y'], description: 'Yinele (veya Ctrl+Shift+Z)' },
        ],
    },
    en: {
        'Quick Tools': [
            { keys: ['Tab'], description: 'Instantly toggle between your last two core tools (e.g. Paint ↔ Select)' },
            { keys: ['B', '/', '1'], description: 'Paint — Click or drag to draw notes (hold for momentary switch)' },
            { keys: ['V', '/', '2'], description: 'Select — Select, move and resize notes (hold for momentary switch)' },
            { keys: ['E', '/', '3'], description: 'Eraser — Click or drag to erase notes' },
            { keys: ['G', '/', '4'], description: 'Slide — Create portamento slide links between notes' },
            { keys: ['C'], description: 'Chopper — Slice selected notes into rhythmic divisions' },
            { keys: ['Alt', 'S / A / F / R / L'], description: 'Switch to Strum, Arpeggio, Flam, Randomize, or Flip' },
        ],
        'Note Editing': [
            { keys: ['Left Click & Drag'], description: 'Draw notes or move selected notes' },
            { keys: ['Right Click & Drag'], description: 'Erase notes instantly from any core tool' },
            { keys: ['Drag Edge'], description: 'Resize note duration' },
            { keys: ['Shift', 'Wheel'], description: 'Adjust duration of hovered or selected notes' },
            { keys: ['Alt', 'Wheel'], description: 'Adjust velocity of selected notes' },
            { keys: ['Ctrl', 'L'], description: 'Link / Legato notes to next note of same pitch' },
            { keys: ['Ctrl', 'G'], description: 'Glue selected notes of the same pitch into one' },
        ],
        'Selection & Copy': [
            { keys: ['Ctrl', 'A'], description: 'Select all notes (or notes inside loop region)' },
            { keys: ['Ctrl', 'I'], description: 'Invert selection' },
            { keys: ['Ctrl', 'D'], description: 'Duplicate selected notes' },
            { keys: ['Ctrl', 'B'], description: 'Sequential duplicate (FL Studio style)' },
            { keys: ['Shift', 'Drag'], description: 'Clone notes while dragging' },
            { keys: ['Ctrl', 'C / X / V'], description: 'Copy, cut, and paste notes' },
            { keys: ['Esc'], description: 'Clear note selection and loop region' },
        ],
        'Timeline': [
            { keys: ['Click / Drag'], description: 'Move the playhead (Shift: off the grid)' },
            { keys: ['Ctrl', 'Drag'], description: 'Set a loop; from inside the loop it moves it (Alt works too)' },
            { keys: ['Drag Edge'], description: 'Make the loop longer or shorter' },
            { keys: ['Double Click', '/', 'Right Click'], description: 'On the loop: remove it. On a marker: name and colour. Elsewhere: set a marker' },
            { keys: ['Shift', 'M'], description: 'Set a marker at the playhead' },
            { keys: ['Alt', '← / →'], description: 'Go to the previous or next marker' },
            { keys: ['Home'], description: 'Back to the start (of the loop, while it is on)' },
        ],
        'Navigation & View': [
            { keys: ['Wheel'], description: 'Vertical scroll (pitch)' },
            { keys: ['Shift', 'Wheel'], description: 'Horizontal scroll (timeline)' },
            { keys: ['Ctrl', 'Wheel'], description: 'Horizontal zoom in / out around cursor (time axis)' },
            { keys: ['Ctrl', 'Shift', 'Wheel'], description: 'Vertical zoom in / out (piano key row height)' },
            { keys: ['+', '/', '-'], description: 'Zoom the time in / out (Shift: the key height)' },
            { keys: ['Ctrl', '0'], description: 'Zoom as it was' },
            { keys: ['Middle Drag'], description: 'Pan canvas freely' },
            { keys: ['Ctrl', 'Shift', 'D'], description: 'Toggle developer FPS/LOD performance HUD' },
            { keys: ['?', '/', 'H'], description: 'Toggle this shortcuts guide' },
        ],
        'Transpose & History': [
            { keys: ['↑ / ↓'], description: 'Move selected notes by a semitone' },
            { keys: ['← / →'], description: 'Move selected notes by a grid step' },
            { keys: ['Shift', '↑ / ↓'], description: 'Move by an octave' },
            { keys: ['Shift', '← / →'], description: 'Move by a bar' },
            { keys: ['Alt', '↑ / ↓'], description: 'Change velocity of selected notes (Shift for fine steps)' },
            { keys: ['M'], description: 'Toggle mute on selected notes' },
            { keys: ['Delete / Backspace'], description: 'Delete selected notes' },
            { keys: ['Ctrl', 'Z'], description: 'Undo last action' },
            { keys: ['Ctrl', 'Y'], description: 'Redo (or Ctrl+Shift+Z)' },
        ],
    },
};

export function ShortcutsPanel({ isOpen, onClose }) {
    const { locale } = useLocale();
    const data = SHORTCUTS_BY_LOCALE[locale] || SHORTCUTS_BY_LOCALE.en;
    const categories = Object.keys(data);
    const [activeCategory, setActiveCategory] = useState(categories[0]);

    useEffect(() => {
        if (!data[activeCategory]) {
            setActiveCategory(categories[0]);
        }
    }, [locale, activeCategory, categories, data]);

    useEffect(() => {
        if (!isOpen) return;
        const handleKeyDown = (e) => {
            if (e.key === 'Escape' || e.key === '?' || e.key === 'h' || e.key === 'H') {
                e.preventDefault();
                onClose();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isOpen, onClose]);

    if (!isOpen) return null;

    const currentItems = data[activeCategory] || data[categories[0]];

    return (
        <div className="shortcuts-panel-overlay" onClick={onClose}>
            <div className="shortcuts-panel" onClick={(e) => e.stopPropagation()}>
                <div className="shortcuts-panel__header">
                    <h2>{locale === 'tr' ? 'Piano Roll Klavye Kısayolları' : 'Piano Roll Keyboard Shortcuts'}</h2>
                    <button type="button" className="shortcuts-panel__close" onClick={onClose} aria-label="Close">
                        ✕
                    </button>
                </div>

                <div className="shortcuts-panel__content">
                    <div className="shortcuts-panel__sidebar">
                        {categories.map((category) => (
                            <button
                                key={category}
                                type="button"
                                className={`shortcuts-panel__category ${activeCategory === category ? 'active' : ''}`}
                                onClick={() => setActiveCategory(category)}
                            >
                                {category}
                            </button>
                        ))}
                    </div>

                    <div className="shortcuts-panel__main">
                        <h3>{activeCategory}</h3>
                        <div className="shortcuts-panel__list">
                            {currentItems.map((shortcut, index) => (
                                <div key={index} className="shortcut-item">
                                    <div className="shortcut-item__keys">
                                        {shortcut.keys.map((key, i) => (
                                            <React.Fragment key={i}>
                                                {key === '/' ? (
                                                    <span className="shortcut-plus">/</span>
                                                ) : (
                                                    <kbd className="shortcut-key">{key}</kbd>
                                                )}
                                                {i < shortcut.keys.length - 1 && key !== '/' && shortcut.keys[i + 1] !== '/' && (
                                                    <span className="shortcut-plus">+</span>
                                                )}
                                            </React.Fragment>
                                        ))}
                                    </div>
                                    <div className="shortcut-item__description">
                                        {shortcut.description}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                <div className="shortcuts-panel__footer">
                    <div className="shortcuts-panel__footer-hint">
                        {locale === 'tr'
                            ? 'İpucu: Klavyeden Çalma (Musical Typing) kapalıyken B/V/E/G veya 1–4 tuşlarıyla araçlar arası anında geçiş yapabilirsin.'
                            : 'Tip: When Musical Typing is OFF, press B/V/E/G or 1–4 for instant tool switching, or Tab to flip between your last two tools.'}
                    </div>
                </div>
            </div>
        </div>
    );
}

export default ShortcutsPanel;
