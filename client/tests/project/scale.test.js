import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectSerializer } from '@/lib/project/ProjectSerializer';
import { getScaleSystem } from '@/lib/music/ScaleSystem';

const scale = getScaleSystem();
afterEach(() => scale.clearScale());

describe('the scale of a project', () => {
  it('comes back when the project is opened again', () => {
    scale.setScale(2, 'minor');
    const { metadata } = JSON.parse(JSON.stringify(ProjectSerializer.serializeCurrentState()));
    scale.setScale(0, 'major');
    ProjectSerializer.deserializeScale(metadata.scale);
    expect(scale.getScale()).toEqual({ root: 2, scaleType: 'minor' });
  });

  it('is also read from projects that call it type', () => {
    ProjectSerializer.deserializeScale({ root: 11, type: 'minor' });
    expect(scale.getScale()).toEqual({ root: 11, scaleType: 'minor' });
  });

  it('does not leak into a project without one, and the piano roll hears of it', () => {
    scale.setScale(2, 'minor');
    const heard = vi.fn();
    const stop = scale.onChange(heard);
    ProjectSerializer.deserializeScale(null);
    expect(scale.getScale()).toBeNull();
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    scale.setScale(0, 'major');
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
