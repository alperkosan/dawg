import { beforeEach, describe, expect, it } from 'vitest';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { projectFingerprint } from '@/lib/project/changeTracker';
import { useArrangementStore } from '@/store/useArrangementStore';

const store = () => useArrangementStore.getState();
const pattern = (id) => ({ id, name: id, data: {}, length: 64, settings: { length: 64, quantization: '16n' } });
const saved = () => JSON.parse(JSON.stringify(ProjectSerializer.serializeCurrentState()));
const reopen = (project) => {
  useArrangementStore.setState({ patterns: {}, patternOrder: [], activePatternId: null });
  ProjectSerializer.deserializePatterns(project.patterns);
  ProjectSerializer.deserializePatternOrder(project.pattern_order, project.active_pattern_id);
};

describe('the pattern a project opens on', () => {
  beforeEach(() => {
    useArrangementStore.setState({
      patterns: { 'pattern-1': pattern('pattern-1'), 'pattern-2': pattern('pattern-2') },
      patternOrder: ['pattern-1', 'pattern-2'],
      activePatternId: 'pattern-2',
    });
  });

  it('is the one that was open when it was saved', () => {
    reopen(saved());
    expect(store().activePatternId).toBe('pattern-2');
  });

  it('is the first one where nothing was remembered, or it is gone', () => {
    const { active_pattern_id: _none, ...older } = saved();
    reopen(older);
    expect(store().activePatternId).toBe('pattern-1');
    reopen({ ...older, active_pattern_id: 'pattern-9' });
    expect(store().activePatternId).toBe('pattern-1');
  });

  it('is not a change to save by itself', () => {
    const before = projectFingerprint();
    store().setActivePatternId('pattern-1');
    expect(projectFingerprint()).toBe(before);
  });
});
