import { it, expect } from 'vitest';
import commandManager from '../../src/lib/commands/CommandManager';
import { getCommandStack } from '../../src/features/piano_roll_v7/lib/tools/CommandStack';
import { ProjectSerializer } from '../../src/lib/project/ProjectSerializer';

it('undo does not reach into the project that was open before', async () => {
  let undone = 0;
  const command = { execute() {}, undo: () => { undone += 1; }, getDescription: () => 'x' };
  commandManager.execute(command);
  getCommandStack().execute(command);
  await ProjectSerializer.clearAll();
  commandManager.undo();
  getCommandStack().undo();
  expect(undone).toBe(0);
});
