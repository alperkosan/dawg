/**
 * Admin Panel — Nocturnal Underground System Console
 * Manages system assets, sample packs, categories, community projects, and presets.
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useAuthStore } from '../store/useAuthStore';
import { useLocale } from '../store/useLocaleStore';
import { useOpenStudio } from '@/hooks/useOpenStudio';
import { apiClient } from '../services/api';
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
  Loader2,
} from 'lucide-react';
import './AdminPanel.css';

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
  const [isLoading, setIsLoading] = useState(false);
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

  const [confirmationModal, setConfirmationModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmText: 'Onayla',
    cancelText: 'Vazgeç',
    variant: 'default',
    onConfirm: null,
  });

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
      const response = await apiClient.listSystemPacks({ limit: 100 });
      setPacks(response.packs || []);
    } catch (error) {
      console.error('Failed to load packs:', error);
    }
  }, []);

  const loadData = useCallback(async (tab = activeTab) => {
    setIsLoading(true);
    try {
      if (tab === 'assets') {
        const response = await apiClient.listSystemAssets({ limit: 1000 });
        setAssets(response.assets || []);
      } else if (tab === 'packs') {
        const response = await apiClient.listSystemPacks({ limit: 100 });
        setPacks(response.packs || []);
      } else if (tab === 'categories') {
        const response = await apiClient.listSystemCategories();
        setCategories(response.categories || []);
      } else if (tab === 'projects') {
        const response = await apiClient.getProjects({ limit: 1000 });
        setProjects(response.projects || []);
      } else if (tab === 'presets') {
        const response = await apiClient.getPresets({ limit: 200 });
        setPresets(response.presets || []);
      }
    } catch (error) {
      console.error('Failed to load admin data:', error);
    } finally {
      setIsLoading(false);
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
    try {
      const { uploadFile: uploadFileService, UploadType } = await import('@/lib/services/uploadService.js');
      const asset = await uploadFileService(file, {
        type: UploadType.SYSTEM_ASSET,
        metadata: { ...metadata, filename: file.name },
        onProgress: (progress) => setUploadProgress(progress),
      });

      apiClient.showToast(
        locale === 'tr' ? `"${asset.name}" yüklendi` : `Asset "${asset.name}" uploaded`,
        'success',
        3000
      );
      await loadData('assets');
      setShowUploadModal(false);
    } catch (error) {
      console.error('Upload failed:', error);
      apiClient.showToast(`${locale === 'tr' ? 'Yükleme hatası' : 'Upload failed'}: ${error.message}`, 'error', 5000);
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
    }
  };

  const handleDeleteAsset = (assetId) => {
    setConfirmationModal({
      isOpen: true,
      title: locale === 'tr' ? 'Sesi Sil' : 'Delete Asset',
      message: locale === 'tr' ? 'Bu sistem sesini silmek istediğine emin misin?' : 'Are you sure you want to delete this asset?',
      confirmText: t('projects.delete'),
      cancelText: t('projects.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        setConfirmationModal((prev) => ({ ...prev, isOpen: false }));
        try {
          await apiClient.deleteSystemAsset(assetId);
          await loadData('assets');
        } catch (error) {
          console.error('Delete asset failed:', error);
        }
      },
    });
  };

  const handleDeletePack = (packId) => {
    setConfirmationModal({
      isOpen: true,
      title: locale === 'tr' ? 'Paketi Sil' : 'Delete Pack',
      message: locale === 'tr' ? 'Bu paketi silmek istediğine emin misin? Bu işlem geri alınamaz.' : 'Delete this pack? This action cannot be undone.',
      confirmText: t('projects.delete'),
      cancelText: t('projects.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        setConfirmationModal((prev) => ({ ...prev, isOpen: false }));
        try {
          await apiClient.deleteSystemPack(packId);
          await loadData('packs');
        } catch (error) {
          console.error('Delete pack failed:', error);
        }
      },
    });
  };

  const handleDeleteSelectedPacks = () => {
    if (selectedPacks.size === 0) return;
    const ids = Array.from(selectedPacks);
    setConfirmationModal({
      isOpen: true,
      title: locale === 'tr' ? 'Seçili Paketleri Sil' : 'Delete Packs',
      message: locale === 'tr' ? `${ids.length} paket kalıcı olarak silinecek.` : `Delete ${ids.length} pack(s)?`,
      confirmText: t('projects.delete'),
      cancelText: t('projects.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        setConfirmationModal((prev) => ({ ...prev, isOpen: false }));
        try {
          await Promise.all(ids.map((id) => apiClient.deleteSystemPack(id)));
          setSelectedPacks(new Set());
          await loadData('packs');
        } catch (error) {
          console.error('Batch delete packs failed:', error);
        }
      },
    });
  };

  const handleDeletePreset = (presetId) => {
    const preset = presets.find((p) => p.id === presetId);
    setConfirmationModal({
      isOpen: true,
      title: locale === 'tr' ? 'Preseti Sil' : 'Delete Preset',
      message: locale === 'tr' ? `"${preset?.name || 'Bu preset'}" silinecek.` : `Delete "${preset?.name || 'this preset'}"?`,
      confirmText: t('projects.delete'),
      cancelText: t('projects.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        setConfirmationModal((prev) => ({ ...prev, isOpen: false }));
        try {
          await apiClient.deletePresetAdmin(presetId);
          await loadData('presets');
        } catch (error) {
          console.error('Delete preset failed:', error);
        }
      },
    });
  };

  const handleDeleteSelectedPresets = () => {
    if (selectedPresets.size === 0) return;
    const ids = Array.from(selectedPresets);
    setConfirmationModal({
      isOpen: true,
      title: locale === 'tr' ? 'Seçili Presetleri Sil' : 'Delete Presets',
      message: locale === 'tr' ? `${ids.length} preset kalıcı olarak silinecek.` : `Delete ${ids.length} preset(s)?`,
      confirmText: t('projects.delete'),
      cancelText: t('projects.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        setConfirmationModal((prev) => ({ ...prev, isOpen: false }));
        try {
          await Promise.all(ids.map((id) => apiClient.deletePresetAdmin(id)));
          setSelectedPresets(new Set());
          await loadData('presets');
        } catch (error) {
          console.error('Batch delete presets failed:', error);
        }
      },
    });
  };

  const handleDeleteSelectedProjects = () => {
    if (selectedProjects.size === 0) return;
    const ids = Array.from(selectedProjects);
    setConfirmationModal({
      isOpen: true,
      title: t('projects.deleteSelected'),
      message: locale === 'tr' ? `${ids.length} proje kalıcı olarak silinecek.` : `Delete ${ids.length} project(s)?`,
      confirmText: t('projects.delete'),
      cancelText: t('projects.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        setConfirmationModal((prev) => ({ ...prev, isOpen: false }));
        try {
          await Promise.all(ids.map((id) => apiClient.deleteProject(id)));
          setSelectedProjects(new Set());
          await loadData('projects');
        } catch (error) {
          console.error('Batch delete projects failed:', error);
        }
      },
    });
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
                onClick={() => setShowUploadModal(true)}
              >
                <Upload size={14} />
                <span>{t('admin.uploadAsset')}</span>
              </button>
            </div>

            {isLoading ? (
              <div className="admin-panel__state">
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
                                setShowEditModal(true);
                              }}
                              title={t('projects.edit')}
                            >
                              <Edit size={14} />
                            </button>
                            <button
                              type="button"
                              className="admin-panel__action-btn admin-panel__action-btn--danger"
                              onClick={() => handleDeleteAsset(asset.id)}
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
                onClick={() => setShowPackModal(true)}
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
                    onClick={handleDeleteSelectedPacks}
                  >
                    <Trash2 size={14} />
                    <span>
                      {t('projects.deleteSelected')} ({selectedPacks.size})
                    </span>
                  </button>
                )}
              </div>
            </div>

            {isLoading ? (
              <div className="admin-panel__state">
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
                        <span>{pack.isFree ? t('admin.free') : `$${pack.price}`}</span>
                      </div>
                      <div className="admin-panel__pack-actions">
                        <button
                          type="button"
                          className="admin-panel__button admin-panel__button--small"
                          onClick={() => {
                            setSelectedPack(pack);
                            setShowPackEditModal(true);
                          }}
                        >
                          <Edit size={13} />
                          <span>{t('projects.edit')}</span>
                        </button>
                        <button
                          type="button"
                          className="admin-panel__button admin-panel__button--small admin-panel__button--danger"
                          onClick={() => handleDeletePack(pack.id)}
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
            {isLoading ? (
              <div className="admin-panel__state">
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
                        setShowCategoryEditModal(true);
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
                    onClick={handleDeleteSelectedProjects}
                  >
                    <Trash2 size={14} />
                    <span>
                      {t('projects.deleteSelected')} ({selectedProjects.size})
                    </span>
                  </button>
                )}
              </div>
            </div>

            {isLoading ? (
              <div className="admin-panel__state">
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
                              onClick={async () => {
                                try {
                                  await apiClient.updateProject(project.id, { isPublic: !project.isPublic });
                                  await loadData('projects');
                                } catch (err) {
                                  console.error('Failed to toggle project visibility:', err);
                                }
                              }}
                              title={project.isPublic ? t('admin.makePrivate') : t('admin.makePublic')}
                            >
                              {project.isPublic ? <Lock size={14} /> : <Globe size={14} />}
                            </button>
                            <button
                              type="button"
                              className="admin-panel__action-btn"
                              onClick={() => {
                                setSelectedProject(project);
                                setShowProjectEditModal(true);
                              }}
                              title={t('admin.editProject')}
                            >
                              <Edit size={14} />
                            </button>
                            <button
                              type="button"
                              className="admin-panel__action-btn admin-panel__action-btn--danger"
                              onClick={() => {
                                setConfirmationModal({
                                  isOpen: true,
                                  title: t('projects.deleteTitle'),
                                  message:
                                    locale === 'tr'
                                      ? `"${project.title || t('projects.untitled')}" kalıcı olarak silinecek.`
                                      : `Delete "${project.title || t('projects.untitled')}"?`,
                                  confirmText: t('projects.delete'),
                                  cancelText: t('projects.cancel'),
                                  variant: 'danger',
                                  onConfirm: async () => {
                                    setConfirmationModal((prev) => ({ ...prev, isOpen: false }));
                                    try {
                                      await apiClient.deleteProject(project.id);
                                      await loadData('projects');
                                    } catch (err) {
                                      console.error('Delete project failed:', err);
                                    }
                                  },
                                });
                              }}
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
                    onClick={handleDeleteSelectedPresets}
                  >
                    <Trash2 size={14} />
                    <span>
                      {t('projects.deleteSelected')} ({selectedPresets.size})
                    </span>
                  </button>
                )}
              </div>
            </div>

            {isLoading ? (
              <div className="admin-panel__state">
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
                              {typeof preset.ratingAvg === 'number' ? preset.ratingAvg.toFixed(1) : '—'}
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
                              onClick={() => handleDeletePreset(preset.id)}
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
          onClose={() => {
            setShowUploadModal(false);
            setUploadProgress(0);
            setIsUploading(false);
          }}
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
          onClose={() => {
            setShowEditModal(false);
            setSelectedAsset(null);
          }}
          onSave={async (updates) => {
            try {
              await apiClient.updateSystemAsset(selectedAsset.id, updates);
              await loadData('assets');
              setShowEditModal(false);
              setSelectedAsset(null);
            } catch (error) {
              console.error('Update asset failed:', error);
            }
          }}
          t={t}
        />
      )}

      {showPackModal && (
        <PackModal
          categories={categories}
          onClose={() => setShowPackModal(false)}
          onSave={async (packData) => {
            try {
              await apiClient.createSystemPack(packData);
              setShowPackModal(false);
              await loadData('packs');
            } catch (error) {
              console.error('Pack creation failed:', error);
            }
          }}
          t={t}
        />
      )}

      {showPackEditModal && selectedPack && (
        <PackEditModal
          pack={selectedPack}
          categories={categories}
          onClose={() => {
            setShowPackEditModal(false);
            setSelectedPack(null);
          }}
          onSave={async (packData) => {
            try {
              await apiClient.updateSystemPack(selectedPack.id, packData);
              await loadData('packs');
              setShowPackEditModal(false);
              setSelectedPack(null);
            } catch (error) {
              console.error('Update pack failed:', error);
            }
          }}
          t={t}
        />
      )}

      {showCategoryEditModal && selectedCategory && (
        <CategoryEditModal
          category={selectedCategory}
          onClose={() => {
            setShowCategoryEditModal(false);
            setSelectedCategory(null);
          }}
          onSave={async (categoryData) => {
            try {
              await apiClient.updateSystemCategory(selectedCategory.id, categoryData);
              await loadCategories();
              setShowCategoryEditModal(false);
              setSelectedCategory(null);
              apiClient.showToast(locale === 'tr' ? 'Kategori güncellendi' : 'Category updated', 'success', 3000);
            } catch (error) {
              console.error('Update category failed:', error);
            }
          }}
          t={t}
        />
      )}

      {showProjectEditModal && selectedProject && (
        <AdminProjectEditModal
          project={selectedProject}
          onClose={() => {
            setShowProjectEditModal(false);
            setSelectedProject(null);
          }}
          onSave={async (updates) => {
            try {
              await apiClient.updateProject(selectedProject.id, updates);
              await loadData('projects');
              setShowProjectEditModal(false);
              setSelectedProject(null);
              apiClient.showToast(locale === 'tr' ? 'Proje güncellendi' : 'Project updated', 'success', 3000);
            } catch (error) {
              console.error('Update project failed:', error);
            }
          }}
          t={t}
        />
      )}

      <ConfirmationModal
        isOpen={confirmationModal.isOpen}
        title={confirmationModal.title}
        message={confirmationModal.message}
        confirmText={confirmationModal.confirmText}
        cancelText={confirmationModal.cancelText}
        variant={confirmationModal.variant}
        onConfirm={confirmationModal.onConfirm}
        onCancel={() => setConfirmationModal((prev) => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
}

function AdminProjectEditModal({ project, onClose, onSave, t }) {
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
      description: formData.description.trim() || undefined,
      bpm: formData.bpm ? parseFloat(formData.bpm) : undefined,
      keySignature: formData.keySignature.trim() || undefined,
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
              value={formData.title}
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
                value={formData.keySignature}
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
          <div className="admin-modal__actions">
            <button type="button" className="admin-panel__button" onClick={onClose}>
              {t('projects.cancel')}
            </button>
            <button type="submit" className="admin-panel__button admin-panel__button--primary">
              {t('projects.save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AssetUploadModal({ categories, packs, onClose, onUpload, uploadProgress = 0, isUploading = false, t }) {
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
    if (!file || !formData.name) return;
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
            <label>Ad *</label>
            <input
              type="text"
              value={formData.name}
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
              <input type="text" value={formData.keySignature} onChange={(e) => setFormData({ ...formData, keySignature: e.target.value })} />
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

          <div className="admin-modal__actions">
            <button type="button" className="admin-panel__button" onClick={onClose} disabled={isUploading}>
              {t('projects.cancel')}
            </button>
            <button type="submit" className="admin-panel__button admin-panel__button--primary" disabled={isUploading || !file}>
              {t('admin.uploadAsset')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AssetEditModal({ asset, categories, packs, onClose, onSave, t }) {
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
      categoryId: formData.categoryId || undefined,
      packId: formData.packId || undefined,
      bpm: formData.bpm ? parseInt(formData.bpm, 10) : undefined,
      keySignature: formData.keySignature || undefined,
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
            <label>Ad *</label>
            <input type="text" value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} required />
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
              <input type="text" value={formData.keySignature} onChange={(e) => setFormData({ ...formData, keySignature: e.target.value })} />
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
          <div className="admin-modal__actions">
            <button type="button" className="admin-panel__button" onClick={onClose}>{t('projects.cancel')}</button>
            <button type="submit" className="admin-panel__button admin-panel__button--primary">{t('projects.save')}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function PackModal({ categories, onClose, onSave, t }) {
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
              <label>Ad *</label>
              <input
                type="text"
                value={formData.name}
                onChange={(e) => {
                  const name = e.target.value;
                  setFormData((prev) => ({
                    ...prev,
                    name,
                    slug: prev.slug ? prev.slug : name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
                  }));
                }}
                required
              />
            </div>
            <div className="admin-modal__field">
              <label>Slug *</label>
              <input
                type="text"
                value={formData.slug}
                onChange={(e) => setFormData({ ...formData, slug: e.target.value.toLowerCase().replace(/\s+/g, '-') })}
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
          <div className="admin-modal__actions">
            <button type="button" className="admin-panel__button" onClick={onClose}>{t('projects.cancel')}</button>
            <button type="submit" className="admin-panel__button admin-panel__button--primary">{t('admin.createPack')}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function PackEditModal({ pack, categories, onClose, onSave, t }) {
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
              <label>Ad *</label>
              <input type="text" value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} required />
            </div>
            <div className="admin-modal__field">
              <label>Slug *</label>
              <input type="text" value={formData.slug} onChange={(e) => setFormData({ ...formData, slug: e.target.value })} required />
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
          <div className="admin-modal__actions">
            <button type="button" className="admin-panel__button" onClick={onClose}>{t('projects.cancel')}</button>
            <button type="submit" className="admin-panel__button admin-panel__button--primary">{t('projects.save')}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function CategoryEditModal({ category, onClose, onSave, t }) {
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
              <label>Ad *</label>
              <input type="text" value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} required />
            </div>
            <div className="admin-modal__field">
              <label>Slug *</label>
              <input type="text" value={formData.slug} onChange={(e) => setFormData({ ...formData, slug: e.target.value })} required />
            </div>
          </div>
          <div className="admin-modal__field">
            <label>{t('projects.fieldDesc')}</label>
            <textarea value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} rows={3} />
          </div>
          <div className="admin-modal__actions">
            <button type="button" className="admin-panel__button" onClick={onClose}>{t('projects.cancel')}</button>
            <button type="submit" className="admin-panel__button admin-panel__button--primary">{t('projects.save')}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
