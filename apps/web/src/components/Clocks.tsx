import { useNow } from '../lib/hooks';

const CITIES: Array<[string, string]> = [
  ['東京', 'Asia/Tokyo'],
  ['ロンドン', 'Europe/London'],
  ['ニューヨーク', 'America/New_York'],
];
const fmts = CITIES.map(([, tz]) => new Intl.DateTimeFormat('ja-JP', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }));

export function Clocks() {
  const now = useNow(1000);
  return (
    <div className="clocks">
      {CITIES.map(([city], i) => (
        <div className="clock" key={city}>
          <span className="city">{city}</span>
          <span className="num">{fmts[i]?.format(now)}</span>
        </div>
      ))}
    </div>
  );
}
