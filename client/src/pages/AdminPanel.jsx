/**
 * Admin Panel — Nocturnal Underground System Console
 * Manages system assets, sample packs, categories, community projects, and presets.
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useAuthStore } from '../store/useAuthStore';
import { useLocale } from '../store/useLocaleStore';
import { useOpenStudio } from '@/hooks/useOpenStudio';
import { apiClient, failureReason } from '../services/api';
import DawgLogo from '../components/common/DawgLogo';
import ConfirmationModal from '../components/common/ConfirmationModal';
import {
  Upload,
  Edit,
  Trash2,
  Plus,
  Search,
  Music,
  Folder,
  Tag,
  Sliders,
  FileText,
  Globe,
  Lock,
  RefreshCw,
  X,
  Headphones,
  Heart,
  GitBranch,
  Download,
  Star,
  ExternalLink,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import './AdminPanel.css';

/** Deletes what is asked for in one request, and says what stayed: { done, failed: [{ id, code }] } */
const DELETE = {
  assets: async ([id]) => {
    await apiClient.deleteSystemAsset(id);
    return { done: [id], failed: [] };
  },
  packs: (ids) => apiClient.deleteSystemPacks(ids),
  presets: (ids) => apiClient.deletePresets(ids),
  projects: (ids) => apiClient.changeProjects('trash', ids),
};
const DELETE_TEXT = { assets: 'Asset', packs: 'Pack', presets: 'Preset', projects: 'Project' };

const slugOf = (name) => name.toLowerCase().replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export default function AdminPanel() {
  const { isAuthenticated, user } = useAuthStore();
  const isAdmin = isAuthenticated && Boolean(user?.isAdmin);
  const { locale, t } = useLocale();
  const openStudio = useOpenStudio();
  const [activeTab, setActiveTab] = useState('assets');
  const [assets, setAssets] = useState([]);
  const [packs, setPacks] = useState([]);
  const [categories, setCategories] = useState([]);
  const [projects, setProjects] = useState([]);
  const [presets, setPresets] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const question = useRef(0); // only the answer for the tab that is open counts
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedAsset, setSelectedAsset] = useState(null);
  const [selectedPack, setSelectedPack] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [selectedProject, setSelectedProject] = useState(null);

  const [selectedPacks, setSelectedPacks] = useState(new Set());
  const [selectedProjects, setSelectedProjects] = useState(new Set());
  const [selectedPresets, setSelectedPresets] = useState(new Set());

  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showPackModal, setShowPackModal] = useState(false);
  const [showPackEditModal, setShowPackEditModal] = useState(false);
  const [showCategoryEditModal, setShowCategoryEditModal] = useState(false);
  const [showProjectEditModal, setShowProjectEditModal] = useState(false);
  // One window is open at a time
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState(null);
  const [deleting, setDeleting] = useState(null); // { kind, items: [{ id, name, foreign }], busy, error }
  const [changing, setChanging] = useState(null); // id of the project whose visibility changes

  const loadCategories = useCallback(async () => {
    try {
      const response = await apiClient.listSystemCategories();
      setCategories(response.categories || []);
    } catch (error) {
      console.error('Failed to load categories:', error);
    }
  }, []);

  const loadPacks = useCallback(async () => {
    try {
      const response = await apiClient.listSystemPacks({ limit: 1000 });
      setPacks(response.packs || []);
    } catch (error) {
      console.error('Failed to load packs:', error);
    }
  }, []);

  const loadData = useCallback(async (tab = activeTab) => {
    const mine = ++question.current;
    setIsLoading(true);
    setLoadError(null);
    try {
      if (tab === 'assets') {
        setAssets((await apiClient.listSystemAssets({ limit: 1000 })).assets || []);
      } else if (tab === 'packs') {
        setPacks((await apiClient.listSystemPacks({ limit: 1000 })).packs || []);
      } else if (tab === 'categories') {
        setCategories((await apiClient.listSystemCategories()).categories || []);
      } else if (tab === 'projects') {
        setProjects((await apiClient.getProjects({ limit: 1000 }, { suppressToasts: true })).projects || []);
      } else if (tab === 'presets') {
        setPresets((await apiClient.getPresets({ limit: 1000 })).presets || []);
      }
    } catch (error) {
      console.error('Failed to load admin data:', error);
      if (mine === question.current) setLoadError(failureReason(error));
    } finally {
      if (mine === question.current) setIsLoading(false);
    }
  }, [activeTab]);

  // Load categories & packs once on mount for modal dropdowns and name lookups
  useEffect(() => {
    if (isAdmin) {
      loadCategories();
      loadPacks();
    }
  }, [isAdmin, loadCategories, loadPacks]);

  // Load active tab data (NOT on searchQuery keystrokes!)
  useEffect(() => {
    if (isAdmin) {
      loadData(activeTab);
    }
  }, [isAdmin, activeTab, loadData]);

  const handleTabSwitch = (nextTab) => {
    setActiveTab(nextTab);
    setSearchQuery('');
  };

  const categoryNameMap = useMemo(() => {
    const map = new Map();
    categories.forEach((c) => map.set(c.id, c.name));
    return map;
  }, [categories]);

  const filteredAssets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return assets;
    return assets.filter(
      (a) =>
        a.name?.toLowerCase().includes(q) ||
        a.description?.toLowerCase().includes(q) ||
        a.packName?.toLowerCase().includes(q) ||
        categoryNameMap.get(a.categoryId)?.toLowerCase().includes(q)
    );
  }, [assets, searchQuery, categoryNameMap]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.title?.toLowerCase().includes(q) ||
        p.description?.toLowerCase().includes(q) ||
        p.authorUsername?.toLowerCase().includes(q) ||
        p.authorDisplayName?.toLowerCase().includes(q)
    );
  }, [projects, searchQuery]);

  const filteredPresets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return presets;
    return presets.filter(
      (p) =>
        p.name?.toLowerCase().includes(q) ||
        p.description?.toLowerCase().includes(q) ||
        p.engineType?.toLowerCase().includes(q)
    );
  }, [presets, searchQuery]);

  const handleUpload = async (file, metadata) => {
    setIsUploading(true);
    setUploadProgress(0);
    setFormError(null);
    try {
      const { uploadFile: uploadFileService, UploadType } = await import('@/lib/services/uploadService.js');
      const asset = await uploadFileService(file, {
        type: UploadType.SYSTEM_ASSET,
        metadata: { ...metadata, filename: file.name },
        onProgress: (progress) => setUploadProgress(progress),
      });

      apiClient.showToast(t('admin.uploaded', { name: asset.name }), 'success');
      setShowUploadModal(false);
      loadData('assets');
    } catch (error) {
      console.error('Upload failed:', error);
      setFormError(`${t('admin.uploadFailed')}: ${failureReason(error)}`);
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
    }
  };

  const open = (show) => {
    setFormError(null);
    show(true);
  };
  const close = (show) => { if (!isSaving) show(false); };

  /** Saves a form. Its window stays, with what was written, until the server has it. */
  const save = async (tab, name, job, show, told = 'admin.saved') => {
    if (isSaving) return;
    setIsSaving(true);
    setFormError(null);
    try {
      await job();
      show(false);
      apiClient.showToast(t(told, { name }), 'success');
      loadData(tab);
    } catch (error) {
      console.error('Save failed:', error);
      setFormError(`${t('admin.saveFailed')}: ${failureReason(error)}`);
    } finally {
      setIsSaving(false);
    }
  };
  const form = { busy: isSaving, error: formError };

  const askToDelete = (kind, rows) => {
    if (!rows.length) return;
    setDeleting({ kind, items: rows.map((row) => ({ id: row.id, name: row.name || row.title || t('projects.untitled'), foreign: row.userId && row.userId !== user.id })) });
  };
  const deletes = `admin.delete${DELETE_TEXT[deleting?.kind || 'assets']}${deleting?.items.length > 1 ? 's' : ''}`;

  const handleDelete = async () => {
    const { kind, items } = deleting;
    setDeleting({ kind, items, busy: true });
    let result;
    try {
      result = await DELETE[kind](items.map((item) => item.id));
    } catch (error) {
      if (error.status !== 404) {
        setDeleting({ kind, items, error: t('admin.leftOne', { reason: failureReason(error) }) });
        return;
      }
      result = { done: [], failed: [] }; // gone already is as good as deleted
    }
    // A project of somebody else that stays has not gone anywhere: an admin may not delete it
    const left = result.failed
      .map(({ id, code }) => ({ ...items.find((item) => item.id === id), code }))
      .filter((item) => item.code !== 'NOT_FOUND' || (kind === 'projects' && item.foreign));
    const stays = new Set(left.map((item) => item.id));
    const gone = new Set(items.map((item) => item.id).filter((id) => !stays.has(id)));
    const without = (rows) => rows.filter((row) => !gone.has(row.id));
    ({ assets: setAssets, packs: setPacks, presets: setPresets, projects: setProjects })[kind](without);
    ({ packs: setSelectedPacks, presets: setSelectedPresets, projects: setSelectedProjects })[kind]?.((ids) => new Set([...ids].filter((id) => !gone.has(id))));

    if (left.length) {
      const reason = [...new Set(left.map(({ code }) => failureReason({ code, status: 403 })))].join(', ');
      setDeleting({ kind, items: left, error: t(gone.size ? 'admin.leftMany' : 'admin.leftOne', { done: gone.size, left: left.length, reason }) });
      return;
    }
    setDeleting(null);
    apiClient.showToast(t(items.length > 1 ? 'admin.deletedMany' : 'admin.deletedOne', { name: items[0].name, n: items.length }), 'success');
  };

  const changeVisibility = async (project) => {
    setChanging(project.id);
    try {
      const { project: now } = await apiClient.updateProject(project.id, { isPublic: !project.isPublic });
      setProjects((all) => all.map((p) => (p.id === project.id ? { ...p, isPublic: now?.isPublic ?? !project.isPublic } : p)));
    } catch {
      apiClient.showToast(t('admin.visibilityFailed'), 'error');
    } finally {
      setChanging(null);
    }
  };

  if (!isAdmin) {
    return (
      <div className="admin-panel">
        <div className="admin-panel__content">
          <div className="admin-panel__state">
            <h2>{t('admin.accessDenied')}</h2>
            <p>{t(isAuthenticated ? 'admin.adminOnly' : 'admin.loginRequired')}</p>
          </div>
        </div>
      </div>
    );
  }

  const tabs = [
    { id: 'assets', label: t('admin.tabAssets'), icon: Music, count: assets.length },
    { id: 'packs', label: t('admin.tabPacks'), icon: Folder, count: packs.length },
    { id: 'categories', label: t('admin.tabCategories'), icon: Tag, count: categories.length },
    { id: 'projects', label: t('admin.tabProjects'), icon: FileText, count: projects.length },
    { id: 'presets', label: t('admin.tabPresets'), icon: Sliders, count: presets.length },
  ];

  const failed = (
    <div className="admin-panel__state" role="alert">
      <AlertCircle size={24} />
      <p>{t('admin.loadFailed')}: {loadError}</p>
      <button type="button" className="admin-panel__button" onClick={() => loadData(activeTab)}>
        <RefreshCw size={14} />
        <span>{t('admin.retry')}</span>
      </button>
    </div>
  );

  return (
    <div className="admin-panel">
      {/* Nocturnal System Console Header */}
      <header className="admin-panel__header">
        <div className="admin-panel__header-inner">
          <div className="admin-panel__brand">
            <div className="admin-panel__logo-box">
              <DawgLogo size={26} variant="icon" />
            </div>
            <div>
              <div className="admin-panel__eyebrow">
                <span className="admin-panel__rec-dot" aria-hidden="true" />
                <span>{t('admin.eyebrow')}</span>
              </div>
              <div className="admin-panel__title-row">
                <h1 className="admin-panel__title">{t('admin.title')}</h1>
                <span className="admin-panel__subtitle">{t('admin.subtitle')}</span>
              </div>
            </div>
          </div>

          <div className="admin-panel__header-right">
            <div className="admin-panel__tabs" role="tablist">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    className={`admin-panel__tab ${activeTab === tab.id ? 'active' : ''}`}
                    onClick={() => handleTabSwitch(tab.id)}
                  >
                    <Icon size={14} />
                    <span>{tab.label}</span>
                    {tab.count > 0 && <span className="admin-panel__tab-count">{tab.count}</span>}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className={`admin-panel__icon-btn ${isLoading ? 'is-spinning' : ''}`}
              onClick={() => loadData(activeTab)}
              title={t('admin.refresh')}
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </div>
      </header>

      <div className="admin-panel__scroll">
      <main className="admin-panel__content">
        {loadError && tabs.find((tab) => tab.id === activeTab).count > 0 && (
          <p className="admin-modal__error" role="alert">{t('admin.loadFailed')}: {loadError}</p>
        )}
        {/* ASSETS TAB */}
        {activeTab === 'assets' && (
          <section className="admin-panel__section">
            <div className="admin-panel__toolbar">
              <div className="admin-panel__search">
                <Search size={14} />
                <input
                  type="text"
                  placeholder={t('admin.searchAssets')}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button type="button" className="admin-panel__search-clear" onClick={() => setSearchQuery('')}>
                    <X size={13} />
                  </button>
                )}
              </div>
              <button
                type="button"
                className="admin-panel__button admin-panel__button--primary"
                onClick={() => open(setShowUploadModal)}
              >
                <Upload size={14} />
                <span>{t('admin.uploadAsset')}</span>
              </button>
            </div>

            {loadError && assets.length === 0 ? failed : isLoading && assets.length === 0 ? (
              <div className="admin-panel__state" role="status">
                <Loader2 size={20} className="admin-spin" />
                <span>{t('admin.loading')}</span>
              </div>
            ) : filteredAssets.length === 0 ? (
              <div className="admin-panel__state">
                <Music size={24} />
                <p>{t('admin.emptyAssets')}</p>
              </div>
            ) : (
              <div className="admin-panel__table">
                <table>
                  <thead>
                    <tr>
                      <th>{locale === 'tr' ? 'Ad' : 'Name'}</th>
                      <th>{locale === 'tr' ? 'Kategori' : 'Category'}</th>
                      <th>{locale === 'tr' ? 'Paket' : 'Pack'}</th>
                      <th>BPM</th>
                      <th>{locale === 'tr' ? 'Ton' : 'Key'}</th>
                      <th>{locale === 'tr' ? 'Boyut' : 'Size'}</th>
                      <th>{locale === 'tr' ? 'Durum' : 'Status'}</th>
                      <th>{locale === 'tr' ? 'İşlem' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAssets.map((asset) => (
                      <tr key={asset.id}>
                        <td>
                          <div className="admin-panel__cell-title">
                            <span>{asset.name}</span>
                            {asset.isPremium && <span className="admin-panel__badge premium">PRO</span>}
                            {asset.isFeatured && <span className="admin-panel__badge featured">TOP</span>}
                          </div>
                          {asset.description && (
                            <div className="admin-panel__cell-sub">{asset.description}</div>
                          )}
                        </td>
                        <td className="admin-panel__mono">
                          {categoryNameMap.get(asset.categoryId) || '—'}
                        </td>
                        <td>{asset.packName || '—'}</td>
                        <td className="admin-panel__mono">{asset.bpm || '—'}</td>
                        <td className="admin-panel__mono">{asset.keySignature || '—'}</td>
                        <td className="admin-panel__mono">
                          {asset.fileSize ? `${(asset.fileSize / 1024 / 1024).toFixed(2)} MB` : '—'}
                        </td>
                        <td>
                          <span className={`admin-panel__status ${asset.isActive ? 'active' : 'inactive'}`}>
                            {asset.isActive ? t('admin.active') : t('admin.inactive')}
                          </span>
                        </td>
                        <td>
                          <div className="admin-panel__actions">
                            <button
                              type="button"
                              className="admin-panel__action-btn"
                              onClick={() => {
                                setSelectedAsset(asset);
                                open(setShowEditModal);
                              }}
                              title={t('projects.edit')}
                            >
                              <Edit size={14} />
                            </button>
                            <button
                              type="button"
                              className="admin-panel__action-btn admin-panel__action-btn--danger"
                              onClick={() => askToDelete('assets', [asset])}
                              title={t('projects.delete')}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* PACKS TAB */}
        {activeTab === 'packs' && (
          <section className="admin-panel__section">
            <div className="admin-panel__toolbar">
              <button
                type="button"
                className="admin-panel__button admin-panel__button--primary"
                onClick={() => open(setShowPackModal)}
              >
                <Plus size={14} />
                <span>{t('admin.createPack')}</span>
              </button>

              <div className="admin-panel__toolbar-actions">
                {packs.length > 0 && (
                  <button
                    type="button"
                    className="admin-panel__button"
                    onClick={() => {
                      if (selectedPacks.size === packs.length) setSelectedPacks(new Set());
                      else setSelectedPacks(new Set(packs.map((p) => p.id)));
                    }}
                  >
                    {selectedPacks.size === packs.length ? t('projects.deselectAll') : t('projects.selectAll')}
                  </button>
                )}
                {selectedPacks.size > 0 && (
                  <button
                    type="button"
                    className="admin-panel__button admin-panel__button--danger"
                    onClick={() => askToDelete('packs', packs.filter((p) => selectedPacks.has(p.id)))}
                  >
                    <Trash2 size={14} />
                    <span>
                      {t('projects.deleteSelected')} ({selectedPacks.size})
                    </span>
                  </button>
                )}
              </div>
            </div>

            {loadError && packs.length === 0 ? failed : isLoading && packs.length === 0 ? (
              <div className="admin-panel__state" role="status">
                <Loader2 size={20} className="admin-spin" />
                <span>{t('admin.loading')}</span>
              </div>
            ) : packs.length === 0 ? (
              <div className="admin-panel__state">
                <Folder size={24} />
                <p>{t('admin.emptyPacks')}</p>
              </div>
            ) : (
              <div className="admin-panel__packs-grid">
                {packs.map((pack) => {
                  const isSelected = selectedPacks.has(pack.id);
                  return (
                    <article
                      key={pack.id}
                      className={`admin-panel__pack-card ${!pack.isActive ? 'admin-panel__pack-card--inactive' : ''} ${isSelected ? 'admin-panel__pack-card--selected' : ''}`}
                    >
                      <div className="admin-panel__pack-top">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {
                            setSelectedPacks((prev) => {
                              const next = new Set(prev);
                              if (next.has(pack.id)) next.delete(pack.id);
                              else next.add(pack.id);
                              return next;
                            });
                          }}
                        />
                        <div className="admin-panel__pack-badges">
                          {!pack.isActive && <span className="admin-panel__badge inactive">{t('admin.inactive')}</span>}
                          {pack.isFeatured && <span className="admin-panel__badge featured">TOP</span>}
                        </div>
                      </div>
                      <h3>{pack.name}</h3>
                      <p className="admin-panel__pack-description">{pack.description || t('admin.noDesc')}</p>
                      <div className="admin-panel__pack-stats">
                        <span>{pack.assetCount || 0} {t('admin.tabAssets').toLowerCase()}</span>
                        <span>{pack.isFree ? t('admin.free') : pack.price ? `$${pack.price}` : '—'}</span>
                      </div>
                      <div className="admin-panel__pack-actions">
                        <button
                          type="button"
                          className="admin-panel__button admin-panel__button--small"
                          onClick={() => {
                            setSelectedPack(pack);
                            open(setShowPackEditModal);
                          }}
                        >
                          <Edit size={13} />
                          <span>{t('projects.edit')}</span>
                        </button>
                        <button
                          type="button"
                          className="admin-panel__button admin-panel__button--small admin-panel__button--danger"
                          onClick={() => askToDelete('packs', [pack])}
                        >
                          <Trash2 size={13} />
                          <span>{t('projects.delete')}</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* CATEGORIES TAB */}
        {activeTab === 'categories' && (
          <section className="admin-panel__section">
            {loadError && categories.length === 0 ? failed : isLoading && categories.length === 0 ? (
              <div className="admin-panel__state" role="status">
                <Loader2 size={20} className="admin-spin" />
                <span>{t('admin.loading')}</span>
              </div>
            ) : categories.length === 0 ? (
              <div className="admin-panel__state">
                <Tag size={24} />
                <p>{t('admin.emptyCategories')}</p>
              </div>
            ) : (
              <div className="admin-panel__categories-list">
                {categories.map((category) => (
                  <div key={category.id} className="admin-panel__category-item">
                    <div className="admin-panel__category-info">
                      <div className="admin-panel__cell-title">
                        <h3>{category.name}</h3>
                        <span className="admin-panel__mono-chip">/{category.slug}</span>
                      </div>
                      <p>{category.description || t('admin.noDesc')}</p>
                    </div>
                    <button
                      type="button"
                      className="admin-panel__button admin-panel__button--small"
                      onClick={() => {
                        setSelectedCategory(category);
                        open(setShowCategoryEditModal);
                      }}
                    >
                      <Edit size={13} />
                      <span>{t('projects.edit')}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* PROJECTS TAB */}
        {activeTab === 'projects' && (
          <section className="admin-panel__section">
            <div className="admin-panel__toolbar">
              <div className="admin-panel__search">
                <Search size={14} />
                <input
                  type="text"
                  placeholder={t('admin.searchProjects')}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button type="button" className="admin-panel__search-clear" onClick={() => setSearchQuery('')}>
                    <X size={13} />
                  </button>
                )}
              </div>

              <div className="admin-panel__toolbar-actions">
                {selectedProjects.size > 0 && (
                  <button
                    type="button"
                    className="admin-panel__button admin-panel__button--danger"
                    onClick={() => askToDelete('projects', projects.filter((p) => selectedProjects.has(p.id)))}
                  >
                    <Trash2 size={14} />
                    <span>
                      {t('projects.deleteSelected')} ({selectedProjects.size})
                    </span>
                  </button>
                )}
              </div>
            </div>

            {loadError && projects.length === 0 ? failed : isLoading && projects.length === 0 ? (
              <div className="admin-panel__state" role="status">
                <Loader2 size={20} className="admin-spin" />
                <span>{t('admin.loading')}</span>
              </div>
            ) : filteredProjects.length === 0 ? (
              <div className="admin-panel__state">
                <FileText size={24} />
                <p>{t('admin.emptyProjects')}</p>
              </div>
            ) : (
              <div className="admin-panel__table">
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: '36px' }}>
                        <input
                          type="checkbox"
                          checked={
                            filteredProjects.length > 0 &&
                            filteredProjects.every((p) => selectedProjects.has(p.id))
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedProjects(new Set(filteredProjects.map((p) => p.id)));
                            } else {
                              setSelectedProjects(new Set());
                            }
                          }}
                        />
                      </th>
                      <th>{locale === 'tr' ? 'Proje' : 'Project'}</th>
                      <th>{locale === 'tr' ? 'Prodüktör' : 'Producer'}</th>
                      <th>BPM</th>
                      <th>{locale === 'tr' ? 'Görünürlük' : 'Visibility'}</th>
                      <th>{locale === 'tr' ? 'İstatistik' : 'Stats'}</th>
                      <th>{locale === 'tr' ? 'Tarih' : 'Created'}</th>
                      <th>{locale === 'tr' ? 'İşlem' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredProjects.map((project) => (
                      <tr key={project.id}>
                        <td>
                          <input
                            type="checkbox"
                            checked={selectedProjects.has(project.id)}
                            onChange={(e) => {
                              setSelectedProjects((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(project.id);
                                else next.delete(project.id);
                                return next;
                              });
                            }}
                          />
                        </td>
                        <td>
                          <div className="admin-panel__cell-title">
                            <span>{project.title || t('projects.untitled')}</span>
                            {project.isUnlisted && (
                              <span className="admin-panel__badge">{t('projects.unlisted')}</span>
                            )}
                          </div>
                          {project.description && (
                            <div className="admin-panel__cell-sub">
                              {project.description.length > 90
                                ? `${project.description.slice(0, 90)}…`
                                : project.description}
                            </div>
                          )}
                        </td>
                        <td className="admin-panel__mono">
                          {project.authorUsername
                            ? `@${project.authorUsername}`
                            : project.userId
                            ? `${project.userId.slice(0, 8)}…`
                            : '—'}
                        </td>
                        <td className="admin-panel__mono">{project.bpm || '—'}</td>
                        <td>
                          <span className={`admin-panel__status ${project.isPublic ? 'active' : 'inactive'}`}>
                            {project.isPublic ? <Globe size={11} /> : <Lock size={11} />}
                            <span>{project.isPublic ? t('projects.public') : t('projects.private')}</span>
                          </span>
                        </td>
                        <td>
                          <div className="admin-panel__stats-inline">
                            <span>
                              <Headphones size={12} />
                              {project.playCount || 0}
                            </span>
                            <span>
                              <Heart size={12} />
                              {project.likeCount || 0}
                            </span>
                            <span>
                              <GitBranch size={12} />
                              {project.remixCount || 0}
                            </span>
                          </div>
                        </td>
                        <td className="admin-panel__mono">
                          {project.createdAt
                            ? new Date(project.createdAt).toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-US')
                            : '—'}
                        </td>
                        <td>
                          <div className="admin-panel__actions">
                            <button
                              type="button"
                              className="admin-panel__action-btn"
                              onClick={() => openStudio(project.id)}
                              title={t('projects.open')}
                            >
                              <ExternalLink size={14} />
                            </button>
                            <button
                              type="button"
                              className="admin-panel__action-btn"
                              disabled={changing === project.id}
                              onClick={() => changeVisibility(project)}
                              title={project.isPublic ? t('admin.makePrivate') : t('admin.makePublic')}
                            >
                              {changing === project.id ? <Loader2 size={14} className="admin-spin" /> : project.isPublic ? <Lock size={14} /> : <Globe size={14} />}
                            </button>
                            <button
                              type="button"
                              className="admin-panel__action-btn"
                              onClick={() => {
                                setSelectedProject(project);
                                open(setShowProjectEditModal);
                              }}
                              title={t('admin.editProject')}
                            >
                              <Edit size={14} />
                            </button>
                            <button
                              type="button"
                              className="admin-panel__action-btn admin-panel__action-btn--danger"
                              onClick={() => askToDelete('projects', [project])}
                              title={t('projects.delete')}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* PRESETS TAB */}
        {activeTab === 'presets' && (
          <section className="admin-panel__section">
            <div className="admin-panel__toolbar">
              <div className="admin-panel__search">
                <Search size={14} />
                <input
                  type="text"
                  placeholder={t('admin.searchPresets')}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button type="button" className="admin-panel__search-clear" onClick={() => setSearchQuery('')}>
                    <X size={13} />
                  </button>
                )}
              </div>

              <div className="admin-panel__toolbar-actions">
                {selectedPresets.size > 0 && (
                  <button
                    type="button"
                    className="admin-panel__button admin-panel__button--danger"
                    onClick={() => askToDelete('presets', presets.filter((p) => selectedPresets.has(p.id)))}
                  >
                    <Trash2 size={14} />
                    <span>
                      {t('projects.deleteSelected')} ({selectedPresets.size})
                    </span>
                  </button>
                )}
              </div>
            </div>

            {loadError && presets.length === 0 ? failed : isLoading && presets.length === 0 ? (
              <div className="admin-panel__state" role="status">
                <Loader2 size={20} className="admin-spin" />
                <span>{t('admin.loading')}</span>
              </div>
            ) : filteredPresets.length === 0 ? (
              <div className="admin-panel__state">
                <Sliders size={24} />
                <p>{t('admin.emptyPresets')}</p>
              </div>
            ) : (
              <div className="admin-panel__table">
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: '36px' }}>
                        <input
                          type="checkbox"
                          checked={
                            filteredPresets.length > 0 &&
                            filteredPresets.every((p) => selectedPresets.has(p.id))
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedPresets(new Set(filteredPresets.map((p) => p.id)));
                            } else {
                              setSelectedPresets(new Set());
                            }
                          }}
                        />
                      </th>
                      <th>{locale === 'tr' ? 'Preset' : 'Preset'}</th>
                      <th>{locale === 'tr' ? 'Tür' : 'Type'}</th>
                      <th>{locale === 'tr' ? 'Motor' : 'Engine'}</th>
                      <th>{locale === 'tr' ? 'İstatistik' : 'Stats'}</th>
                      <th>{locale === 'tr' ? 'Tarih' : 'Created'}</th>
                      <th>{locale === 'tr' ? 'İşlem' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPresets.map((preset) => (
                      <tr key={preset.id}>
                        <td>
                          <input
                            type="checkbox"
                            checked={selectedPresets.has(preset.id)}
                            onChange={(e) => {
                              setSelectedPresets((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(preset.id);
                                else next.delete(preset.id);
                                return next;
                              });
                            }}
                          />
                        </td>
                        <td>
                          <div className="admin-panel__cell-title">
                            <span>{preset.name}</span>
                            {preset.isFeatured && <span className="admin-panel__badge featured">TOP</span>}
                          </div>
                          {preset.description && (
                            <div className="admin-panel__cell-sub">
                              {preset.description.length > 90
                                ? `${preset.description.slice(0, 90)}…`
                                : preset.description}
                            </div>
                          )}
                        </td>
                        <td>
                          <span className={`admin-panel__badge ${preset.presetType === 'instrument' ? 'featured' : 'premium'}`}>
                            {preset.presetType}
                          </span>
                        </td>
                        <td className="admin-panel__mono">{preset.engineType}</td>
                        <td>
                          <div className="admin-panel__stats-inline">
                            <span>
                              <Download size={12} />
                              {preset.downloadsCount || 0}
                            </span>
                            <span>
                              <Star size={12} />
                              {preset.ratingCount ? Number(preset.ratingAvg).toFixed(1) : '—'}
                            </span>
                          </div>
                        </td>
                        <td className="admin-panel__mono">
                          {new Date(preset.createdAt).toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-US')}
                        </td>
                        <td>
                          <div className="admin-panel__actions">
                            <button
                              type="button"
                              className="admin-panel__action-btn admin-panel__action-btn--danger"
                              onClick={() => askToDelete('presets', [preset])}
                              title={t('projects.delete')}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </main>
      </div>

      {/* Modals */}
      {showUploadModal && (
        <AssetUploadModal
          categories={categories}
          packs={packs}
          error={formError}
          onClose={() => { if (!isUploading) setShowUploadModal(false); }}
          onUpload={handleUpload}
          uploadProgress={uploadProgress}
          isUploading={isUploading}
          t={t}
        />
      )}

      {showEditModal && selectedAsset && (
        <AssetEditModal
          asset={selectedAsset}
          categories={categories}
          packs={packs}
          onClose={() => close(setShowEditModal)}
          {...form}
          onSave={(updates) => save('assets', updates.name, () => apiClient.updateSystemAsset(selectedAsset.id, updates), setShowEditModal)}
          t={t}
        />
      )}

      {showPackModal && (
        <PackModal
          categories={categories}
          onClose={() => close(setShowPackModal)}
          {...form}
          onSave={(pack) => save('packs', pack.name, () => apiClient.createSystemPack(pack), setShowPackModal, 'admin.created')}
          t={t}
        />
      )}

      {showPackEditModal && selectedPack && (
        <PackEditModal
          pack={selectedPack}
          categories={categories}
          onClose={() => close(setShowPackEditModal)}
          {...form}
          onSave={(pack) => save('packs', pack.name, () => apiClient.updateSystemPack(selectedPack.id, pack), setShowPackEditModal)}
          t={t}
        />
      )}

      {showCategoryEditModal && selectedCategory && (
        <CategoryEditModal
          category={selectedCategory}
          onClose={() => close(setShowCategoryEditModal)}
          {...form}
          onSave={(category) => save('categories', category.name, () => apiClient.updateSystemCategory(selectedCategory.id, category), setShowCategoryEditModal)}
          t={t}
        />
      )}

      {showProjectEditModal && selectedProject && (
        <AdminProjectEditModal
          project={selectedProject}
          onClose={() => close(setShowProjectEditModal)}
          {...form}
          onSave={(updates) => save('projects', updates.title, () => apiClient.updateProject(selectedProject.id, updates, { suppressToasts: true }), setShowProjectEditModal)}
          t={t}
        />
      )}

      <ConfirmationModal
        isOpen={Boolean(deleting)}
        variant="danger"
        title={t(deletes)}
        message={t(`${deletes}Text`, { name: deleting?.items[0].name, n: deleting?.items.length })}
        confirmText={t('projects.delete')}
        cancelText={t('projects.cancel')}
        busy={deleting?.busy}
        busyText={t(deleting?.items.length > 1 ? 'admin.deletingMany' : 'admin.deleting', { n: deleting?.items.length })}
        error={deleting?.error}
        onConfirm={handleDelete}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

/** The foot of every form here: why it was not saved, and the buttons */
function FormEnd({ busy, error, label, busyLabel, onClose, disabled, t }) {
  return (
    <>
      {error && !busy && <p className="admin-modal__error" role="alert">{error}</p>}
      <div className="admin-modal__actions">
        <button type="button" className="admin-panel__button" onClick={onClose} disabled={busy}>
          {t('projects.cancel')}
        </button>
        <button type="submit" className="admin-panel__button admin-panel__button--primary" disabled={busy || disabled}>
          {busy && <Loader2 size={14} className="admin-spin" />}
          {t(busy ? busyLabel || 'admin.saving' : label || 'projects.save')}
        </button>
      </div>
    </>
  );
}

function AdminProjectEditModal({ project, onClose, onSave, busy, error, t }) {
  const [formData, setFormData] = useState({
    title: project.title || '',
    description: project.description || '',
    bpm: project.bpm || '',
    keySignature: project.keySignature || '',
    isPublic: Boolean(project.isPublic),
    isUnlisted: Boolean(project.isUnlisted),
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!formData.title.trim()) return;
    onSave({
      title: formData.title.trim(),
      description: formData.description.trim() || null,
      bpm: formData.bpm ? parseFloat(formData.bpm) : undefined,
      keySignature: formData.keySignature.trim() || null,
      isPublic: formData.isPublic,
      isUnlisted: formData.isUnlisted,
    });
  };

  return (
    <div className="admin-modal-overlay" onClick={onClose}>
      <div className="admin-modal" onClick={(e) => e.stopPropagation()}>
        <div className="admin-modal__header">
          <h2>{t('admin.editProject')}</h2>
          <button type="button" className="admin-modal__close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <form className="admin-modal__form" onSubmit={handleSubmit}>
          <div className="admin-modal__field">
            <label>{t('projects.fieldTitle')} *</label>
            <input
              type="text"
              value={formData.title} maxLength={255}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              required
            />
          </div>
          <div className="admin-modal__field">
            <label>{t('projects.fieldDesc')}</label>
            <textarea
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              rows={3}
            />
          </div>
          <div className="admin-modal__row">
            <div className="admin-modal__field">
              <label>{t('projects.fieldBpm')}</label>
              <input
                type="number"
                min="0.1"
                max="999"
                step="any"
                value={formData.bpm}
                onChange={(e) => setFormData({ ...formData, bpm: e.target.value })}
              />
            </div>
            <div className="admin-modal__field">
              <label>{t('projects.fieldKey')}</label>
              <input
                type="text"
                value={formData.keySignature} maxLength={10}
                onChange={(e) => setFormData({ ...formData, keySignature: e.target.value })}
              />
            </div>
          </div>
          <div className="admin-modal__row">
            <label className="admin-modal__checkbox">
              <input
                type="checkbox"
                checked={formData.isPublic}
                onChange={(e) => setFormData({ ...formData, isPublic: e.target.checked })}
              />
              <span>{t('projects.public')}</span>
            </label>
            <label className="admin-modal__checkbox">
              <input
                type="checkbox"
                checked={formData.isUnlisted}
                onChange={(e) => setFormData({ ...formData, isUnlisted: e.target.checked })}
              />
              <span>{t('projects.unlisted')}</span>
            </label>
          </div>
          <FormEnd busy={busy} error={error} onClose={onClose} t={t} />
        </form>
      </div>
    </div>
  );
}

function AssetUploadModal({ categories, packs, onClose, onUpload, uploadProgress = 0, isUploading = false, error, t }) {
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    categoryId: '',
    packId: '',
    bpm: '',
    keySignature: '',
    tags: '',
    isPremium: false,
    isFeatured: false,
    isActive: true,
  });
  const [file, setFile] = useState(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef(null);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!file || !formData.name.trim()) return;
    const tags = formData.tags
      ? formData.tags.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    onUpload(file, {
      ...formData,
      bpm: formData.bpm ? parseInt(formData.bpm, 10) : undefined,
      tags,
    });
  };

  return (
    <div className="admin-modal-overlay" onClick={onClose}>
      <div className="admin-modal" onClick={(e) => e.stopPropagation()}>
        <div className="admin-modal__header">
          <h2>{t('admin.uploadTitle')}</h2>
          <button type="button" className="admin-modal__close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <form className="admin-modal__form" onSubmit={handleSubmit}>
          <div
            className={`admin-modal__dropzone ${isDragOver ? 'admin-modal__dropzone--active' : ''} ${file ? 'admin-modal__dropzone--filled' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) {
                setFile(f);
                if (!formData.name) setFormData((prev) => ({ ...prev, name: f.name.replace(/\.[^.]+$/, '') }));
              }
            }}
            onClick={() => fileInputRef.current?.click()}
          >
            <input
              type="file"
              accept="audio/*"
              ref={fileInputRef}
              className="admin-modal__dropzone-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  setFile(f);
                  if (!formData.name) setFormData((prev) => ({ ...prev, name: f.name.replace(/\.[^.]+$/, '') }));
                }
              }}
            />
            <Upload size={22} />
            <div>
              <strong>{file ? file.name : t('admin.uploadAsset')}</strong>
              <small>{file ? `${(file.size / 1024 / 1024).toFixed(2)} MB` : 'WAV, MP3, OGG'}</small>
            </div>
          </div>

          <div className="admin-modal__field">
            <label>{t('admin.name')} *</label>
            <input
              type="text"
              value={formData.name} maxLength={255}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              required
            />
          </div>
          <div className="admin-modal__field">
            <label>{t('projects.fieldDesc')}</label>
            <textarea
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              rows={2}
            />
          </div>
          <div className="admin-modal__row">
            <div className="admin-modal__field">
              <label>{t('admin.tabCategories')}</label>
              <select value={formData.categoryId} onChange={(e) => setFormData({ ...formData, categoryId: e.target.value })}>
                <option value="">—</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </select>
            </div>
            <div className="admin-modal__field">
              <label>{t('admin.tabPacks')}</label>
              <select value={formData.packId} onChange={(e) => setFormData({ ...formData, packId: e.target.value })}>
                <option value="">—</option>
                {packs.map((pack) => (
                  <option key={pack.id} value={pack.id}>{pack.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="admin-modal__row">
            <div className="admin-modal__field">
              <label>BPM</label>
              <input type="number" value={formData.bpm} onChange={(e) => setFormData({ ...formData, bpm: e.target.value })} />
            </div>
            <div className="admin-modal__field">
              <label>{t('projects.fieldKey')}</label>
              <input type="text" value={formData.keySignature} maxLength={10} onChange={(e) => setFormData({ ...formData, keySignature: e.target.value })} />
            </div>
          </div>
          <div className="admin-modal__row">
            <label className="admin-modal__checkbox">
              <input type="checkbox" checked={formData.isActive} onChange={(e) => setFormData({ ...formData, isActive: e.target.checked })} />
              <span>{t('admin.active')}</span>
            </label>
            <label className="admin-modal__checkbox">
              <input type="checkbox" checked={formData.isFeatured} onChange={(e) => setFormData({ ...formData, isFeatured: e.target.checked })} />
              <span>Featured</span>
            </label>
          </div>

          {isUploading && (
            <div className="admin-modal__progress">
              <div className="admin-modal__progress-bar">
                <div className="admin-modal__progress-fill" style={{ width: `${uploadProgress}%` }} />
              </div>
              <span className="admin-modal__progress-text">%{Math.round(uploadProgress)}</span>
            </div>
          )}

          <FormEnd busy={isUploading} error={error} label="admin.uploadAsset" busyLabel="admin.uploading" disabled={!file || !formData.name.trim()} onClose={onClose} t={t} />
        </form>
      </div>
    </div>
  );
}

function AssetEditModal({ asset, categories, packs, onClose, onSave, busy, error, t }) {
  const [formData, setFormData] = useState({
    name: asset.name,
    description: asset.description || '',
    categoryId: asset.categoryId || '',
    packId: asset.packId || '',
    bpm: asset.bpm || '',
    keySignature: asset.keySignature || '',
    tags: asset.tags?.join(', ') || '',
    isActive: asset.isActive,
    isPremium: asset.isPremium,
    isFeatured: asset.isFeatured,
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    onSave({
      name: formData.name,
      description: formData.description,
      // null clears what was there
      categoryId: formData.categoryId || null,
      packId: formData.packId || null,
      bpm: formData.bpm ? parseInt(formData.bpm, 10) : null,
      keySignature: formData.keySignature.trim() || null,
      tags: formData.tags ? formData.tags.split(',').map((s) => s.trim()).filter(Boolean) : [],
      isActive: formData.isActive,
      isPremium: formData.isPremium,
      isFeatured: formData.isFeatured,
    });
  };

  return (
    <div className="admin-modal-overlay" onClick={onClose}>
      <div className="admin-modal" onClick={(e) => e.stopPropagation()}>
        <div className="admin-modal__header">
          <h2>{t('admin.editAsset')}</h2>
          <button type="button" className="admin-modal__close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <form className="admin-modal__form" onSubmit={handleSubmit}>
          <div className="admin-modal__field">
            <label>{t('admin.name')} *</label>
            <input type="text" value={formData.name} maxLength={255} onChange={(e) => setFormData({ ...formData, name: e.target.value })} required />
          </div>
          <div className="admin-modal__field">
            <label>{t('projects.fieldDesc')}</label>
            <textarea value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} rows={2} />
          </div>
          <div className="admin-modal__row">
            <div className="admin-modal__field">
              <label>{t('admin.tabCategories')}</label>
              <select value={formData.categoryId} onChange={(e) => setFormData({ ...formData, categoryId: e.target.value })}>
                <option value="">—</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </select>
            </div>
            <div className="admin-modal__field">
              <label>{t('admin.tabPacks')}</label>
              <select value={formData.packId} onChange={(e) => setFormData({ ...formData, packId: e.target.value })}>
                <option value="">—</option>
                {packs.map((pack) => (
                  <option key={pack.id} value={pack.id}>{pack.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="admin-modal__row">
            <div className="admin-modal__field">
              <label>BPM</label>
              <input type="number" value={formData.bpm} onChange={(e) => setFormData({ ...formData, bpm: e.target.value })} />
            </div>
            <div className="admin-modal__field">
              <label>{t('projects.fieldKey')}</label>
              <input type="text" value={formData.keySignature} maxLength={10} onChange={(e) => setFormData({ ...formData, keySignature: e.target.value })} />
            </div>
          </div>
          <div className="admin-modal__row">
            <label className="admin-modal__checkbox">
              <input type="checkbox" checked={formData.isActive} onChange={(e) => setFormData({ ...formData, isActive: e.target.checked })} />
              <span>{t('admin.active')}</span>
            </label>
            <label className="admin-modal__checkbox">
              <input type="checkbox" checked={formData.isPremium} onChange={(e) => setFormData({ ...formData, isPremium: e.target.checked })} />
              <span>Premium</span>
            </label>
          </div>
          <FormEnd busy={busy} error={error} onClose={onClose} t={t} />
        </form>
      </div>
    </div>
  );
}

function PackModal({ categories, onClose, onSave, busy, error, t }) {
  const [formData, setFormData] = useState({
    name: '',
    slug: '',
    description: '',
    isFree: true,
    price: '',
    categoryId: '',
    tags: '',
    isFeatured: false,
    isActive: true,
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!formData.name || !formData.slug) return;
    onSave({
      ...formData,
      price: formData.price ? parseFloat(formData.price) : undefined,
      tags: formData.tags ? formData.tags.split(',').map((s) => s.trim()).filter(Boolean) : [],
    });
  };

  return (
    <div className="admin-modal-overlay" onClick={onClose}>
      <div className="admin-modal" onClick={(e) => e.stopPropagation()}>
        <div className="admin-modal__header">
          <h2>{t('admin.createPack')}</h2>
          <button type="button" className="admin-modal__close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <form className="admin-modal__form" onSubmit={handleSubmit}>
          <div className="admin-modal__row">
            <div className="admin-modal__field">
              <label>{t('admin.name')} *</label>
              <input
                type="text"
                value={formData.name} maxLength={255}
                onChange={(e) => {
                  const name = e.target.value;
                  setFormData((prev) => ({
                    ...prev,
                    name,
                    // Follows the name until somebody writes one of their own
                    slug: prev.slug === slugOf(prev.name) ? slugOf(name) : prev.slug,
                  }));
                }}
                required
              />
            </div>
            <div className="admin-modal__field">
              <label>Slug *</label>
              <input
                type="text"
                value={formData.slug} maxLength={255}
                onChange={(e) => setFormData({ ...formData, slug: e.target.value.toLowerCase().replace(/\s+/g, '-') })}
                pattern="[a-zA-Z0-9\-]+"
                title={t('admin.dashes')}
                required
              />
            </div>
          </div>
          <div className="admin-modal__field">
            <label>{t('projects.fieldDesc')}</label>
            <textarea value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} rows={2} />
          </div>
          <div className="admin-modal__row">
            <div className="admin-modal__field">
              <label>{t('admin.tabCategories')}</label>
              <select value={formData.categoryId} onChange={(e) => setFormData({ ...formData, categoryId: e.target.value })}>
                <option value="">—</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </select>
            </div>
            <label className="admin-modal__checkbox" style={{ alignSelf: 'end', marginBottom: 18 }}>
              <input type="checkbox" checked={formData.isFree} onChange={(e) => setFormData({ ...formData, isFree: e.target.checked })} />
              <span>{t('admin.free')}</span>
            </label>
          </div>
          <FormEnd busy={busy} error={error} label="admin.createPack" onClose={onClose} t={t} />
        </form>
      </div>
    </div>
  );
}

function PackEditModal({ pack, categories, onClose, onSave, busy, error, t }) {
  const [formData, setFormData] = useState({
    name: pack.name || '',
    slug: pack.slug || '',
    description: pack.description || '',
    isFree: pack.isFree !== undefined ? pack.isFree : true,
    price: pack.price || '',
    categoryId: pack.categoryId || '',
    tags: pack.tags?.join(', ') || '',
    isFeatured: Boolean(pack.isFeatured),
    isActive: pack.isActive !== undefined ? pack.isActive : true,
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!formData.name || !formData.slug) return;
    onSave({
      ...formData,
      price: formData.price ? parseFloat(formData.price) : undefined,
      tags: formData.tags ? formData.tags.split(',').map((s) => s.trim()).filter(Boolean) : [],
    });
  };

  return (
    <div className="admin-modal-overlay" onClick={onClose}>
      <div className="admin-modal" onClick={(e) => e.stopPropagation()}>
        <div className="admin-modal__header">
          <h2>{t('admin.editPack')}</h2>
          <button type="button" className="admin-modal__close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <form className="admin-modal__form" onSubmit={handleSubmit}>
          <div className="admin-modal__row">
            <div className="admin-modal__field">
              <label>{t('admin.name')} *</label>
              <input type="text" value={formData.name} maxLength={255} onChange={(e) => setFormData({ ...formData, name: e.target.value })} required />
            </div>
            <div className="admin-modal__field">
              <label>Slug *</label>
              <input type="text" value={formData.slug} maxLength={255} onChange={(e) => setFormData({ ...formData, slug: e.target.value })} required />
            </div>
          </div>
          <div className="admin-modal__field">
            <label>{t('projects.fieldDesc')}</label>
            <textarea value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} rows={2} />
          </div>
          <div className="admin-modal__row">
            <div className="admin-modal__field">
              <label>{t('admin.tabCategories')}</label>
              <select value={formData.categoryId} onChange={(e) => setFormData({ ...formData, categoryId: e.target.value })}>
                <option value="">—</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </select>
            </div>
            <label className="admin-modal__checkbox" style={{ alignSelf: 'end', marginBottom: 18 }}>
              <input type="checkbox" checked={formData.isActive} onChange={(e) => setFormData({ ...formData, isActive: e.target.checked })} />
              <span>{t('admin.active')}</span>
            </label>
          </div>
          <FormEnd busy={busy} error={error} onClose={onClose} t={t} />
        </form>
      </div>
    </div>
  );
}

function CategoryEditModal({ category, onClose, onSave, busy, error, t }) {
  const [formData, setFormData] = useState({
    name: category.name || '',
    slug: category.slug || '',
    description: category.description || '',
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!formData.name || !formData.slug) return;
    onSave(formData);
  };

  return (
    <div className="admin-modal-overlay" onClick={onClose}>
      <div className="admin-modal" onClick={(e) => e.stopPropagation()}>
        <div className="admin-modal__header">
          <h2>{t('admin.editCategory')}</h2>
          <button type="button" className="admin-modal__close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <form className="admin-modal__form" onSubmit={handleSubmit}>
          <div className="admin-modal__row">
            <div className="admin-modal__field">
              <label>{t('admin.name')} *</label>
              <input type="text" value={formData.name} maxLength={255} onChange={(e) => setFormData({ ...formData, name: e.target.value })} required />
            </div>
            <div className="admin-modal__field">
              <label>Slug *</label>
              <input type="text" value={formData.slug} maxLength={255} onChange={(e) => setFormData({ ...formData, slug: e.target.value })} required />
            </div>
          </div>
          <div className="admin-modal__field">
            <label>{t('projects.fieldDesc')}</label>
            <textarea value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} rows={3} />
          </div>
          <FormEnd busy={busy} error={error} onClose={onClose} t={t} />
        </form>
      </div>
    </div>
  );
}
