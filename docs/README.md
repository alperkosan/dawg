# 📚 DAWG Documentation Hub

Start here for navigation. **For coding agents: the working revision's source and tests take precedence over earlier reports, migration checklists and plans.** Treat `docs/archive/` and any marked historical analysis as context, not implementation instructions. [Features](./FEATURES.md), [file index](./system_index/file_index.md) and [plugin kit](../client/src/components/plugins/kit/README.md) are current entry points. Verify actual integration and runtime behavior before declaring a capability missing or complete. Run `node scripts/check-doc-links.mjs` from the repository root after documentation changes; it checks inline relative file links in non-archive Markdown (not external URLs, heading anchors or reference-style links).

---

## 🗺️ Navigation

### Level 1: Quick Start
| Document | Description |
|:---|:---|
| [Project README](../README.md) | Project overview, installation, and quick start guide. |

### Level 2: System Overviews
| Document | Description |
|:---|:---|
| [🏗️ Architecture](./ARCHITECTURE.md) | High-level system design, layers, and design patterns. |
| [🎵 Features](./FEATURES.md) | Code-backed feature navigation map; static evidence, not release status. |
| [⚡ Optimizations](./OPTIMIZATIONS.md) | Performance analysis and optimization history. |
| [🔬 Engineering Analysis](./ENGINEERING_ANALYSIS.md) | Critical review: what could be improved. |
| [🛠️ Improvement Roadmap](./ARCHITECTURE_IMPROVEMENT_ROADMAP.md) | Historical roadmap; revalidate against current source. |


### Level 3: Deep Dives

#### Audio Engine
| Document | Description |
|:---|:---|
| [Engine Internals](../client/src/lib/ARCHITECTURE.md) | Detailed audio engine architecture, data flow diagrams. |
| [DSP Protocol](./system_index/audio_engine/02_dsp_protocol.md) | JSON message schema for Worklet communication. |

#### Frontend (Client)
| Document | Description |
|:---|:---|
| [UI Component System](./system_index/client/02_ui_component_system.md) | Props API for Knobs, Faders, and custom controls. |
| [Piano Roll v7](../client/src/features/piano_roll_v7/PianoRoll.jsx) | Current UI entry; [V3 interactions](../client/src/features/piano_roll_v7/hooks/useNoteInteractionsV3.js). |
| [Controls Library](../client/src/components/controls/README.md) | Component usage and styling. |

#### Backend (Server)
| Document | Description |
|:---|:---|
| [Database & API](./system_index/server/02_database_schema.md) | PostgreSQL schema and Fastify API endpoints. |
| [Server Setup](../server/README.md) | Neon, Bunny CDN, and Vercel deployment. |

#### Plugins
| Document | Description |
|:---|:---|
| [Plugin Quickstart](./PLUGIN_DEVELOPMENT_QUICKSTART.md) | How to create a new audio plugin. |
| [Standardization Guide](./PLUGIN_STANDARDIZATION_GUIDE.md) | Plugin structure and API standards. |
| [Component Library](./PLUGIN_COMPONENT_LIBRARY.md) | Reusable UI components for plugins. |

---

## 📂 Directory Structure

```
docs/
├── README.md               # 👈 You are here (Documentation Hub)
├── ARCHITECTURE.md         # Level 2: System overview
├── FEATURES.md             # Level 2: Feature list
├── OPTIMIZATIONS.md        # Level 2: Performance
├── system_index/           # Level 3: Deep dives
│   ├── audio_engine/       # Audio DSP specs
│   ├── client/             # Frontend specs
│   └── server/             # Backend specs
├── features/               # Feature-specific docs
├── optimizations/          # Performance analysis
├── bugs/                   # Bug tracking
└── archive/                # Historical/completed docs
```

### 📁 Subdirectory Indexes

| Directory | Index | Description |
|:---|:---|:---|
| `features/` | [📋 Feature Index](./features/README.md) | All feature design docs (AI Instrument, Mixer, Timeline). |
| `optimizations/` | [⚡ Optimization Index](./optimizations/README.md) | Canvas, CPU, memory optimization docs. |
| `bugs/` | [🐛 Bug Tracker](./bugs/README.md) | Current bugs and analysis documents. |
| `system_index/` | [🔍 System Index](./system_index/index.md) | Deep dive specs (DSP, UI, Database). |
| `analysis/` | [📊 39 Analysis Files](./analysis/) | MIDI, Scheduling, Playback, Plugin analysis. |


---

## ⚡ Performance Quick Reference

| Component | Most Expensive Function | Cost |
|:---|:---|:---|
| **UnifiedMixer** | `process_mix()` in Wasm | ~15% CPU under load |
| **Piano Roll** | `renderNotes()` on large patterns | Canvas redraw |
| **Plugin System** | `postMessage()` to Worklet | Reduced 98% via batching |

> For detailed performance analysis, see [OPTIMIZATIONS.md](./OPTIMIZATIONS.md).

---

**Navigation reviewed:** 2026-12-29. Linked historical reports keep their own dates; this is not a blanket revalidation.
