import { useEffect, useState } from 'react';
import { AudioEngineGlobal } from '@/lib/core/AudioEngineGlobal';

const setSpeaker = (name) => AudioEngineGlobal.get()?.mixerService?.listening?.setSpeaker(name);

/** Which speaker the user hears the mix on. Never outlives the open mixer: nobody should wonder where the bass went. */
export function useListenAs(isVisible) {
  const [speaker, choose] = useState('normal');
  useEffect(() => { setSpeaker(speaker); }, [speaker]);
  useEffect(() => { if (!isVisible) choose('normal'); }, [isVisible]);
  useEffect(() => () => setSpeaker('normal'), []);
  return [speaker, choose];
}
