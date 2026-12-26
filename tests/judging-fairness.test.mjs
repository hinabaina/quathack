import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { unequalJudging } from '../src/lib/judging.js';

const team = (team_id, case_id, team_status = 'submitted') => ({ team_id, case_id, team_status });
const sheet = (team_id, judge_id) => ({ team_id, judge_id, judge_name: 'Judge ' + judge_id });

describe('equal judging', () => {
  const teams = [team('a', 'case1'), team('b', 'case1'), team('c', 'case2'), team('d', 'case1', 'rejected')];
  it('names the judges a team is missing within its own case', () => {
    assert.deepEqual(unequalJudging(teams, [sheet('a', 1), sheet('a', 2), sheet('b', 1), sheet('c', 3)]), { b: ['Judge 2'] });
  });
  it('is silent when everyone scored everyone or nobody started', () => {
    assert.deepEqual(unequalJudging(teams, []), {});
    assert.deepEqual(unequalJudging(teams, [sheet('a', 1), sheet('b', 1), sheet('c', 3)]), {});
  });
});
