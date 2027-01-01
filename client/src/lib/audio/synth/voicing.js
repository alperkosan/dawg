/**
 * Which way of sounding a synth has. No dial: a project or preset keeps the one it was made with, so what is
 * finished never changes, and a new sound gets the current one. What each number brought:
 * 0  from before the synths were revoiced; those carry no value, whoever reads them writes 0
 * 1  the revoiced synths: long waves, the filter envelope by velocity, the drive that leaves the level alone
 * 2  the filter drive has no wall at full scale, and with Legato on only notes that overlap glide
 * 3  the two organs keep their pitch and sit in their own octave, see organs.js
 */
export const VOICING = 3;

export const roomyDrive = (voicing) => voicing >= 2;
export const organsInTune = (voicing) => voicing >= 3;
export const glidesByHand = (voicing) => voicing >= 2;
