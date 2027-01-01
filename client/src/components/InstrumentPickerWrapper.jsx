/**
 * ✅ FIX: InstrumentPicker wrapper component
 * Handles instrument selection and calls ChannelRack's handleAddNewInstrument
 * via EventBus to avoid prop drilling
 */
import React, { useEffect } from 'react';
import { usePanelsStore } from '@/store/usePanelsStore';
import InstrumentPicker from '@/features/channel_rack/InstrumentPicker';
import EventBus from '@/lib/core/EventBus';
import { useToast } from '@/providers/ToastProvider';
import { replaceSound } from '@/services/drumKits';
import { useInstrumentsStore } from '@/store/useInstrumentsStore';
import { translate } from '@/store/useLocaleStore';

export function InstrumentPickerWrapper() {
  const isOpen = usePanelsStore(state => state.isInstrumentPickerOpen);
  const setOpen = usePanelsStore(state => state.setInstrumentPickerOpen);

  const replacingId = usePanelsStore(state => state.replacingChannelId);
  const replacing = useInstrumentsStore(state => (replacingId ? state.instruments.find(({ id }) => id === replacingId) : undefined));
  const { showToast } = useToast();

  useEffect(() => {
    if (!isOpen) return;

    const handleInstrumentSelect = (instrumentData) => {
      // Emit event for ChannelRack to handle
      EventBus.emit('instrument-picker:select', instrumentData);
      setOpen(false);
    };

    EventBus.on('instrument-picker:select-internal', handleInstrumentSelect);

    return () => {
      EventBus.off('instrument-picker:select-internal', handleInstrumentSelect);
    };
  }, [isOpen, setOpen]);

  if (!isOpen) return null;

  const replace = async (chosen, name) => {
    setOpen(false);
    const whole = await replaceSound(replacing.id, chosen, name);
    showToast(translate(whole ? 'rack.replaced' : 'rack.replacedDry', { name }), 'info', whole ? 2200 : 5000);
  };

  return (
    <InstrumentPicker
      replacing={replacing}
      onSelectInstrument={replacing ? replace : (instrumentData) => {
        // Emit internal event that wrapper listens to
        EventBus.emit('instrument-picker:select-internal', instrumentData);
      }}
      onClose={() => setOpen(false)}
    />
  );
}








