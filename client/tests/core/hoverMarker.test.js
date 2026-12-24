import { expect, it, vi } from 'vitest';
import { TransportController } from '@/lib/core/TransportController';

function timelines(...ids) {
  const controller = new TransportController();
  return [controller, ...ids.map((id) => {
    const element = document.createElement('div');
    const at = { marker: null };
    controller.registerTimeline(id, element, {
      calculatePosition: (x) => x,
      onGhostPositionChange: (step) => { at.marker = step; },
      updateCallback: (_step, marker) => { at.marker = marker; },
    });
    at.mouse = (type, clientX = 0) => element.dispatchEvent(new MouseEvent(type, { clientX }));
    return at;
  })];
}

it('the hover marker shows only in the timeline under the mouse', () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const [controller, rack, pianoRoll] = timelines('rack', 'piano-roll');
  pianoRoll.mouse('mousemove', 40);
  expect([rack.marker, pianoRoll.marker]).toEqual([null, 40]);
  controller._updateAllTimelinesBatched(3); // the playhead moves on while the mouse rests
  expect([rack.marker, pianoRoll.marker]).toEqual([null, 40]);
  rack.mouse('mousemove', 8); // straight into the other window
  expect([rack.marker, pianoRoll.marker]).toEqual([8, null]);
  rack.mouse('mouseleave');
  expect([rack.marker, pianoRoll.marker]).toEqual([null, null]);
});
