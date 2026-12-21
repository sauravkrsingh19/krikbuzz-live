import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceState, bucketForRuns, initialState, nextBucket, nextOverPosition } from '../src/state.js';
import { inningsScore, oversText } from '../src/match.js';

test('prediction buckets', () => {
  assert.equal(bucketForRuns(0), '0-5');
  assert.equal(bucketForRuns(5), '0-5');
  assert.equal(bucketForRuns(6), '6-10');
  assert.equal(bucketForRuns(10), '6-10');
  assert.equal(bucketForRuns(11), '11+');
  assert.equal(nextBucket('0-5'), '6-10');
  assert.equal(nextBucket('6-10'), '11+');
  assert.equal(nextBucket('11+'), null);
});

test('overs are counted in legal balls only', () => {
  assert.equal(oversText(0), '0.0');
  assert.equal(oversText(6), '1.0');
  assert.equal(oversText(7), '1.1');
  assert.equal(oversText(12), '2.0');
  assert.equal(oversText(13), '2.1');
  const score = inningsScore([
    { legal: 1, runs: 4, wicket: 0 },
    { legal: 1, runs: 6, wicket: 1 },
    { legal: 0, runs: 9, wicket: 0 }
  ]);
  assert.equal(score.runs, 19);
  assert.equal(score.wickets, 1);
  assert.equal(score.balls, 2);
  assert.equal(score.oversText, '0.2');
});

test('state advances over boundaries and swaps strike', () => {
  const s = initialState('demo');
  assert.equal(s.over, 1);
  assert.equal(s.ball_in_over, 0);
  assert.equal(s.striker_idx, 0);
  assert.equal(s.non_striker_idx, 1);
  for (let i = 0; i < 6; i += 1) advanceState(s, { runs: 0, wicket: 0 });
  assert.equal(s.over, 2);
  assert.equal(s.ball_in_over, 0);
  assert.equal(s.striker_idx, 1);
  assert.equal(s.non_striker_idx, 0);
});

test('wickets mark batsmen out and move to next innings after ten', () => {
  const s = initialState('demo');
  advanceState(s, { runs: 0, wicket: 1 });
  assert.equal(s.wkts, 1);
  assert.equal(s.striker_idx, 2);
  for (let i = 0; i < 9; i += 1) advanceState(s, { runs: 0, wicket: 1 });
  assert.equal(s.innings, 2);
  assert.equal(s.over, 1);
  assert.equal(s.ball_in_over, 0);
  assert.equal(s.wkts, 0);
  assert.equal(s.out_mask, 0);
});

test('over sequence wraps innings and cycles', () => {
  assert.deepEqual(nextOverPosition(1, 1, 20), { cycle: 1, innings: 2, over: 1 });
  assert.deepEqual(nextOverPosition(1, 2, 20), { cycle: 2, innings: 1, over: 1 });
  assert.deepEqual(nextOverPosition(2, 1, 7), { cycle: 2, innings: 1, over: 8 });
});
