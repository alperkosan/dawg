import React from 'react';
import { Plus } from 'lucide-react';

/** The head of a lane nothing is on yet */
export const EmptyLane = ({ name, height, title, onTake }) => (
  <button type="button" className="arr-v2-lane" style={{ height: `${height}px` }} onClick={onTake} title={title}>
    <span>{name}</span>
    <Plus size={12} />
  </button>
);
