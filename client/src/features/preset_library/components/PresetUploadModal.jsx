/**
 * Preset Upload Modal
 * Upload new preset to community library
 */

import { useState } from 'react';
import { X, Upload, Tag, Folder, Loader2 } from 'lucide-react';
import { apiClient, failureReason } from '@/services/api.js';
import { askMember } from '@/store/useAuthStore';
import { useLocale } from '@/store/useLocaleStore';
import './PresetUploadModal.css';

export default function PresetUploadModal({ isOpen, onClose, initialData }) {
    const { t } = useLocale();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [formData, setFormData] = useState({
        name: '',
        description: '',
        category: '',
        tags: '',
        genre: '',
    });

    if (!isOpen) return null;

    const close = () => { if (!busy) onClose(); };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (busy || !askMember()) return;
        const name = formData.name.trim();
        if (!name) {
            setError(t('presetLib.nameMissing'));
            return;
        }
        setError(null);
        setBusy(true);
        try {
            await apiClient.uploadPreset({
                name,
                description: formData.description.trim(),
                presetType: initialData?.presetType || 'instrument',
                engineType: initialData?.engineType || 'zenith',
                category: formData.category || undefined,
                genre: formData.genre || undefined,
                tags: [...new Set(formData.tags.split(',').map((tag) => tag.trim().slice(0, 50)).filter(Boolean))].slice(0, 10),
                presetData: initialData?.presetData || {},
                isPublic: true,
            });
        } catch (reason) {
            console.error('Failed to upload preset:', reason);
            setError(`${t('presetLib.uploadFailed')}: ${failureReason(reason)}`);
            setBusy(false);
            return;
        }
        apiClient.showToast(t('presetLib.uploaded', { name }), 'success');
        onClose();
    };

    const handleChange = (e) => {
        const { name, value } = e.target;
        setFormData(prev => ({
            ...prev,
            [name]: value,
        }));
    };

    return (
        <div className="preset-upload-modal-overlay" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
            <div className="preset-upload-modal" role="dialog" aria-modal="true" aria-label={t('presetLib.uploadTitle')} aria-busy={busy}>
                <div className="preset-upload-modal-header">
                    <h2>
                        <Upload size={20} />
                        {t('presetLib.uploadTitle')}
                    </h2>
                    <button type="button" onClick={close} disabled={busy} aria-label={t('presetLib.close')} className="preset-upload-modal-close">
                        <X size={20} />
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="preset-upload-modal-form" noValidate>
                    <div className="preset-upload-modal-field">
                        <label htmlFor="name">{t('presetLib.name')} *</label>
                        <input
                            type="text"
                            id="name"
                            name="name"
                            value={formData.name}
                            onChange={handleChange}
                            maxLength={255}
                            autoFocus
                            placeholder={t('presetLib.nameHint')}
                        />
                    </div>

                    <div className="preset-upload-modal-field">
                        <label htmlFor="description">{t('presetLib.description')}</label>
                        <textarea
                            id="description"
                            name="description"
                            value={formData.description}
                            onChange={handleChange}
                            rows={3}
                            maxLength={2000}
                            placeholder={t('presetLib.descriptionHint')}
                        />
                    </div>

                    <div className="preset-upload-modal-row">
                        <div className="preset-upload-modal-field">
                            <label htmlFor="category">
                                <Folder size={14} />
                                {t('presetLib.category')}
                            </label>
                            <select
                                id="category"
                                name="category"
                                value={formData.category}
                                onChange={handleChange}
                            >
                                <option value="">{t('presetLib.none')}</option>
                                {initialData?.presetType === 'effect' ? (
                                    <>
                                        <option value="dynamics">Dynamics</option>
                                        <option value="eq">EQ</option>
                                        <option value="spatial">Spatial (Reverb/Delay)</option>
                                        <option value="modulation">Modulation</option>
                                        <option value="distortion">Distortion/Bitcrush</option>
                                        <option value="utility">Utility</option>
                                    </>
                                ) : (
                                    <>
                                        <option value="bass">Bass</option>
                                        <option value="lead">Lead</option>
                                        <option value="pad">Pad</option>
                                        <option value="fx">FX</option>
                                        <option value="keys">Keys</option>
                                        <option value="drums">Drums/Percussion</option>
                                    </>
                                )}
                            </select>
                        </div>

                        <div className="preset-upload-modal-field">
                            <label htmlFor="genre">{t('presetLib.genre')}</label>
                            <select
                                id="genre"
                                name="genre"
                                value={formData.genre}
                                onChange={handleChange}
                            >
                                <option value="">{t('presetLib.none')}</option>
                                <option value="edm">EDM / Techno</option>
                                <option value="hiphop">Hip-Hop / Trap</option>
                                <option value="ambient">Ambient / Cinematic</option>
                                <option value="rock">Rock / Metal</option>
                                <option value="house">House / Disco</option>
                                <option value="pop">Pop / R&B</option>
                            </select>
                        </div>
                    </div>

                    <div className="preset-upload-modal-field">
                        <label htmlFor="tags">
                            <Tag size={14} />
                            {t('presetLib.tags')}
                        </label>
                        <input
                            type="text"
                            id="tags"
                            name="tags"
                            value={formData.tags}
                            onChange={handleChange}
                            maxLength={500}
                            placeholder={t('presetLib.tagsHint')}
                        />
                    </div>

                    {error && <p className="preset-upload-modal-error" role="alert">{error}</p>}
                    <div className="preset-upload-modal-actions">
                        <button type="button" onClick={close} disabled={busy} className="preset-upload-modal-cancel">
                            {t('presetLib.cancel')}
                        </button>
                        <button type="submit" disabled={busy} className="preset-upload-modal-submit">
                            {busy ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
                            {t(busy ? 'presetLib.uploading' : 'presetLib.upload')}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
