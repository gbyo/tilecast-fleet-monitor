/** Fleets to look at the board with. Times are relative to `NOW`. */
export const NOW = Date.parse("2026-12-03T17:40:00Z"); // 11:40 AM in Chicago

type Row = Record<string, string>;

const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

/** Digits for 24 hours, oldest first. The last is the hour of `NOW`. */
const open = (from: number, to: number, last = 6) =>
  Array.from({ length: 24 }, (_, index) => {
    const local = (12 + index) % 24; // 12 PM yesterday to 11 AM today
    const on = local >= from && local < to;
    return index === 23 ? (on ? last : 0) : on ? 9 : 0;
  });

const day = open(7, 21);
const shop = open(6, 18);
const always = Array.from({ length: 24 }, (_, i) => (i === 23 ? 6 : 9));
/** A power cut from 2 PM to 4 PM yesterday. */
const cut = (hours: number[]) => hours.map((v, i) => (i === 2 ? 2 : i === 3 ? 0 : i === 4 ? 5 : v));
const until = (hours: number[], index: number, partial: number) =>
  hours.map((v, i) => (i < index ? v : i === index ? partial : 0));

function screen(name: string, state: string, health: string, presentation: string, contact: number, hours: number[]): Row {
  return { kind: "screen", screen: name, state, health, presentation, contact: ago(contact), history: hours.join("") };
}

function fleet(rows: Row[], extra: Partial<Row> = {}): Row[] {
  const count = (state: string) => rows.filter((row) => row.state === state).length;
  const playing = Array.from({ length: 24 }, (_, hour) =>
    rows.reduce((sum, row) => sum + Number(row.history?.[hour] ?? 0) / 9 / (hour === 23 ? 6 / 9 : 1), 0).toFixed(1),
  );
  return [
    {
      kind: "fleet",
      state: "ok",
      counts: [...["offline", "impaired", "healthy", "idle"].map(count), count("healthy")].join(" "),
      contact: ago(2),
      history: playing.join(" "),
      ...extra,
    },
    ...rows,
  ];
}

const library = [
  screen("Teen Room", "offline", "Offline", "", 148, until(cut(day), 21, 2)),
  screen("Story Corner", "impaired", "Playback error", "Story time", 1, until(cut(day), 22, 4)),
  screen("Cafe Menu", "healthy", "Playing", "Menu", 1, shop),
  screen("Children’s Desk", "healthy", "Playing", "Story time", 1, cut(day)),
  screen("Circulation", "healthy", "Playing", "Welcome", 1, cut(day)),
  screen("Entrance", "healthy", "Playing", "Welcome", 1, always),
  screen("Meeting Room A", "healthy", "Playing", "Room schedule", 1, day),
  screen("Meeting Room B", "healthy", "Playing", "Room schedule", 1, day),
  screen("New Arrivals", "healthy", "Playing", "New this week", 1, day),
  screen("Second Floor", "healthy", "Playing", "Events", 1, day),
  screen("Staff Lounge", "healthy", "Playing", "Staff notices", 1, shop),
  screen("Auditorium", "idle", "Idle", "", 1, open(18, 21)),
];

const buildings: [string, string, number[]][] = [
  ["Admissions", "Visit days", open(8, 17)],
  ["Arts Center", "Season 2026", open(9, 22)],
  ["Bookstore", "This week", open(9, 18)],
  ["Dining Hall", "Menus", open(6, 21)],
  ["Engineering", "Campus loop", open(7, 22)],
  ["Field House", "Game day", open(10, 23)],
  ["Health Center", "Clinic hours", always],
  ["Library", "Hours and events", open(7, 24)],
  ["Residence Hall", "Campus loop", always],
  ["Science Center", "Campus loop", open(7, 21)],
  ["Student Union", "Campus loop", open(7, 24)],
];
const spots = ["Entrance", "Lobby", "North", "South", "Upper Level", "Elevators"];
const campus = buildings
  .flatMap(([building, playing, hours], b) =>
    spots.slice(0, b % 2 ? 5 : 6).map((spot, i) => {
      const name = `${building} ${spot}`;
      const lane = hours.map((v, hour) => ((b * 7 + i * 5 + hour) % 61 === 0 ? Math.min(v, 4) : v));
      if (name === "Dining Hall South") return screen(name, "offline", "Offline", "", 148, until(lane, 21, 2));
      if (name === "Field House Lobby") return screen(name, "offline", "Offline", "", 61 * 12, until(lane, 11, 6));
      if (name === "Science Center Lobby") return screen(name, "impaired", "Low storage", playing, 1, lane);
      if (building === "Arts Center" && i > 2) return screen(name, "idle", "Idle", "", 1, open(18, 22));
      return screen(name, "healthy", "Playing", playing, 1, lane);
    }),
  )
  .sort((a, b) => {
    const order = ["offline", "impaired", "healthy", "idle"];
    return order.indexOf(a.state!) - order.indexOf(b.state!) || a.screen!.localeCompare(b.screen!);
  });

export const cases: Record<string, Row[]> = {
  library: fleet(library),
  healthy: fleet(library.filter((row) => row.state === "healthy")),
  idle: fleet(library.map((row) => ({ ...row, state: "idle", health: "Idle", presentation: "" }))),
  one: fleet(library.slice(5, 6)),
  three: fleet(library.slice(1, 4)),
  fresh: fleet(library.map((row) => ({ ...row, history: "" })), { history: "" }),
  twenty: fleet(campus.slice(0, 20)),
  campus: fleet(campus).slice(0, 100),
  district: fleet(Array.from({ length: 4 }, () => campus).flat()).slice(0, 100),
  stale: fleet(library, { contact: ago(52) }),
  partial: fleet(campus, { state: "partial" }).slice(0, 100),
  unavailable: fleet([], { state: "unavailable", counts: "", history: "" }),
  empty: fleet([], { history: "" }),
  waiting: [],
};
