export const TEAMS = {
  india: {
    id: 'india',
    name: 'India',
    players: [
      'R Sharma', 'V Kohli', 'S Gill', 'KL Rahul', 'I Kishan',
      'R Jadeja', 'Hardik Pandya', 'R Ashwin', 'J Bumrah', 'M Siraj', 'Axar Patel'
    ]
  },
  australia: {
    id: 'australia',
    name: 'Australia',
    players: [
      'T Head', 'T Marsh', 'M Marsh', 'S Smith', 'M Starc',
      'P Cummins', 'A Carey', 'G Maxwell', 'M Scowcroft', 'N Ellis', 'L Amahle'
    ]
  },
  england: {
    id: 'england',
    name: 'England',
    players: [
      'J Buttler', 'B Stokes', 'J Root', 'H Brook', 'O Pope',
      'B Carse', 'S Woakes', 'M Wood', 'T Atkinson', 'G Atkinson', 'J Overton'
    ]
  },
  southafrica: {
    id: 'southafrica',
    name: 'South Africa',
    players: [
      'T Bavuma', 'Q de Kock', 'H Klaasen', 'D Miller', 'D du Plessis',
      'K Rabada', 'A Nortje', 'T Shamsi', 'G Coetzee', 'W Norton', 'L Ngidi'
    ]
  },
  pakistan: {
    id: 'pakistan',
    name: 'Pakistan',
    players: [
      'B Azam', 'F Zaman', 'S Iftikhar', 'I Ahmed', 'M Rizwan',
      'S Afridi', 'H Rauf', 'N Shah', 'A Ali', 'M Nawaz', 'F Arafat'
    ]
  },
  newzealand: {
    id: 'newzealand',
    name: 'New Zealand',
    players: [
      'D Mitchell', 'F Allen', 'G Phillips', 'D Conway', 'M Chapman',
      'T Southee', 'M Henry', 'J Duffy', 'B Phillips', 'M Santner', 'N Kelly'
    ]
  },
  westindies: {
    id: 'westindies',
    name: 'West Indies',
    players: [
      'B King', 'N Pooran', 'R Powell', 'S Hope', 'J Charles',
      'A Joseph', 'A King', 'K Mayers', 'R Chase', 'J Holder', 'A Russell'
    ]
  },
  srilanka: {
    id: 'srilanka',
    name: 'Sri Lanka',
    players: [
      'P Salt', 'P Nissanka', 'K Mendis', 'D Shanaka', 'N Dickwella',
      'M Theekshana', 'W Hasaranga', 'D Wellalage', 'B Rajapaksa', 'M Chameera', 'S Kumara'
    ]
  }
};

export const OVERS_PER_INNINGS = 20;
export const WKTS_PER_INNINGS = 10;
export const BUCKETS = ['0-5', '6-10', '11+'];

const teamByName = new Map(Object.values(TEAMS).map((t) => [t.name, t]));

export function teamPlayers(name) {
  return teamByName.get(name)?.players ?? [];
}

export function teamsForMatch(team1, team2, innings) {
  return innings === 1
    ? { batting: team1, bowling: team2 }
    : { batting: team2, bowling: team1 };
}

export function initialState(matchId = 'demo', team1 = 'India', team2 = 'Australia') {
  const { batting, bowling } = teamsForMatch(team1, team2, 1);
  return {
    match_id: matchId,
    team1,
    team2,
    cycle: 1,
    innings: 1,
    over: 1,
    ball_in_over: 0,
    striker_idx: 0,
    non_striker_idx: 1,
    bowler_idx: 0,
    wkts: 0,
    out_mask: 0,
    batting_team: batting,
    bowling_team: bowling
  };
}

function isOut(state, idx) {
  return (state.out_mask & (1 << idx)) !== 0;
}

function pickNextBatsman(state) {
  const players = teamPlayers(state.batting_team);
  const start = state.striker_idx;
  for (let step = 1; step <= players.length; step += 1) {
    const idx = (start + step) % players.length;
    if (idx !== state.non_striker_idx && !isOut(state, idx)) return idx;
  }
  return (start + 1) % players.length;
}

function resetCrease(state) {
  state.striker_idx = 0;
  state.non_striker_idx = 1;
  state.wkts = 0;
  state.out_mask = 0;
  state.ball_in_over = 0;
  state.bowler_idx = 0;
  const teams = teamsForMatch(state.team1, state.team2, state.innings);
  state.batting_team = teams.batting;
  state.bowling_team = teams.bowling;
}

export function nextOverPosition(cycle, innings, over) {
  if (over < OVERS_PER_INNINGS) return { cycle, innings, over: over + 1 };
  if (innings === 1) return { cycle, innings: 2, over: 1 };
  return { cycle: cycle + 1, innings: 1, over: 1 };
}

function moveToNextInnings(state) {
  if (state.innings === 1) {
    state.innings = 2;
    state.over = 1;
  } else {
    state.cycle += 1;
    state.innings = 1;
    state.over = 1;
  }
  resetCrease(state);
}

function moveToNextOver(state) {
  const pos = nextOverPosition(state.cycle, state.innings, state.over);
  const inningsChanged = pos.cycle !== state.cycle || pos.innings !== state.innings;
  state.cycle = pos.cycle;
  state.innings = pos.innings;
  state.over = pos.over;
  state.ball_in_over = 0;
  if (inningsChanged) {
    resetCrease(state);
    return;
  }
  const [a, b] = [state.striker_idx, state.non_striker_idx];
  state.striker_idx = b;
  state.non_striker_idx = a;
  const bowlingPlayers = teamPlayers(state.bowling_team);
  state.bowler_idx = (state.bowler_idx + 1) % bowlingPlayers.length;
}

// Apply the outcome of the delivery that was just bowled, then move the
// simulator to the next delivery. `state` is mutated in place.
export function advanceState(state, { runs = 0, wicket = 0 } = {}) {
  if (wicket) {
    state.out_mask |= 1 << state.striker_idx;
    state.wkts += 1;
    state.striker_idx = pickNextBatsman(state);
  } else if (runs % 2 === 1) {
    const tmp = state.striker_idx;
    state.striker_idx = state.non_striker_idx;
    state.non_striker_idx = tmp;
  }

  state.ball_in_over += 1;
  const inningsEnded = state.wkts >= WKTS_PER_INNINGS;
  const overEnded = state.ball_in_over >= 6;

  if (inningsEnded) {
    moveToNextInnings(state);
  } else if (overEnded) {
    moveToNextOver(state);
  }
}

export function currentBatsman(state) {
  return teamPlayers(state.batting_team)[state.striker_idx] ?? 'Unknown';
}

export function currentBowler(state) {
  return teamPlayers(state.bowling_team)[state.bowler_idx] ?? 'Unknown';
}

export function nextBucket(bucket) {
  const idx = BUCKETS.indexOf(bucket);
  return idx >= 0 && idx < BUCKETS.length - 1 ? BUCKETS[idx + 1] : null;
}

export function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}
