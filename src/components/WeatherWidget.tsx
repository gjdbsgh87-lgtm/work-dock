import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Droplets, LocateFixed, MapPin, Wind } from 'lucide-react';

type Loc = { city: string; lat: number; lon: number };
type CurrentWeather = {
  temp: number;
  apparent: number;
  humidity: number;
  code: number;
  windSpeed: number;
  windDir: number;
  precip: number;
};
type DailyForecast = {
  date: string;
  code: number;
  tMax: number;
  tMin: number;
  precipSum: number;
  precipProb: number;
  windMax: number;
  gustMax: number;
  isLongRange?: boolean;
};
type HourlyForecast = {
  time: string;
  date: string;
  hour: string;
  code: number;
  temp: number;
  windSpeed: number;
  windDir: number;
  gust: number;
  precipProb: number;
  precip: number;
};

const PAJU_LOC: Loc = { city: '파주시', lat: 37.7599, lon: 126.78 };

function weatherIcon(code: number) {
  if (code === 0) return '☀️';
  if (code <= 3) return '⛅';
  if (code <= 48) return '🌫️';
  if (code <= 67) return '🌧️';
  if (code <= 77) return '❄️';
  return '⛈️';
}

function weatherText(code: number) {
  if (code === 0) return '맑음';
  if (code <= 3) return '구름 조금';
  if (code <= 48) return '안개';
  if (code <= 67) return '비';
  if (code <= 77) return '눈';
  return '뇌우';
}

function windDirLabel(deg: number) {
  const dirs = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
  return dirs[Math.round(deg / 45) % 8];
}

function weekdayLabel(dateStr: string) {
  const d = new Date(`${dateStr}T00:00:00`);
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  return `${d.getMonth() + 1}/${d.getDate()}(${days[d.getDay()]})`;
}

export function useWeatherData() {
  const [loc, setLoc] = useState<Loc>(() => {
    try {
      const saved = localStorage.getItem('dock_weather_loc');
      return saved ? JSON.parse(saved) : PAJU_LOC;
    } catch {
      return PAJU_LOC;
    }
  });
  const [current, setCurrent] = useState<CurrentWeather | null>(null);
  const [daily, setDaily] = useState<DailyForecast[]>([]);
  const [hourly, setHourly] = useState<HourlyForecast[]>([]);

  useEffect(() => {
    let alive = true;
    const fetchWeather = async () => {
      try {
        // 1) 16일 정밀 예보 + 시간별 예보
        const url =
          `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}` +
          `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,precipitation` +
          `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max` +
          `&hourly=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation_probability,precipitation` +
          `&wind_speed_unit=ms&forecast_days=16&timezone=Asia%2FSeoul`;
        const res = await fetch(url);
        const data = await res.json();
        if (!alive) return;

        if (data.current) {
          setCurrent({
            temp: Math.round(data.current.temperature_2m),
            apparent: Math.round(data.current.apparent_temperature),
            humidity: Math.round(data.current.relative_humidity_2m),
            code: data.current.weather_code,
            windSpeed: Number(data.current.wind_speed_10m?.toFixed(1) ?? 0),
            windDir: data.current.wind_direction_10m ?? 0,
            precip: Number(data.current.precipitation?.toFixed(1) ?? 0)
          });
        }

        let rows: DailyForecast[] = [];
        if (data.daily?.time) {
          rows = data.daily.time.map((date: string, i: number) => ({
            date,
            code: data.daily.weather_code[i] ?? 0,
            tMax: Math.round(data.daily.temperature_2m_max[i] ?? 0),
            tMin: Math.round(data.daily.temperature_2m_min[i] ?? 0),
            precipSum: Number((data.daily.precipitation_sum[i] ?? 0).toFixed(1)),
            precipProb: data.daily.precipitation_probability_max[i] ?? 0,
            windMax: Number((data.daily.wind_speed_10m_max[i] ?? 0).toFixed(1)),
            gustMax: Number((data.daily.wind_gusts_10m_max[i] ?? 0).toFixed(1)),
            isLongRange: false
          }));
        }

        // 2) 17~30일 장기 전망 (Open-Meteo Seasonal API) 추가
        try {
          const seasonalUrl =
            `https://seasonal-api.open-meteo.com/v1/seasonal?latitude=${loc.lat}&longitude=${loc.lon}` +
            `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max` +
            `&wind_speed_unit=ms&forecast_days=31&timezone=Asia%2FSeoul`;
          const sRes = await fetch(seasonalUrl);
          if (sRes.ok) {
            const sData = await sRes.json();
            if (alive && sData?.daily?.time) {
              const existing = new Set(rows.map((r) => r.date));
              const times: string[] = sData.daily.time;
              // seasonal API는 앙상블 멤버(temperature_2m_max_member01...) 또는 단일 배열 반환
              const pickAvg = (prefix: string, idx: number): number | null => {
                if (Array.isArray(sData.daily[prefix]) && sData.daily[prefix][idx] != null) {
                  return Number(sData.daily[prefix][idx]);
                }
                const keys = Object.keys(sData.daily).filter((k) => k.startsWith(`${prefix}_member`));
                if (keys.length === 0) return null;
                let sum = 0;
                let cnt = 0;
                for (const k of keys) {
                  const v = sData.daily[k]?.[idx];
                  if (typeof v === 'number' && !isNaN(v)) {
                    sum += v;
                    cnt++;
                  }
                }
                return cnt > 0 ? sum / cnt : null;
              };

              for (let i = 0; i < times.length && rows.length < 30; i++) {
                const date = times[i];
                if (existing.has(date)) continue;
                const tMax = pickAvg('temperature_2m_max', i);
                const tMin = pickAvg('temperature_2m_min', i);
                if (tMax == null || tMin == null) continue;
                const precip = Math.max(0, pickAvg('precipitation_sum', i) ?? 0);
                const wind = Math.max(0, pickAvg('wind_speed_10m_max', i) ?? 0);
                const code = precip >= 3 ? 61 : precip >= 0.8 ? 3 : 0;
                const precipProb = precip >= 5 ? 70 : precip >= 2 ? 50 : precip >= 0.5 ? 30 : 10;
                rows.push({
                  date,
                  code,
                  tMax: Math.round(tMax),
                  tMin: Math.round(tMin),
                  precipSum: Number(precip.toFixed(1)),
                  precipProb,
                  windMax: Number(wind.toFixed(1)),
                  gustMax: Number((wind * 1.4).toFixed(1)),
                  isLongRange: true
                });
              }
            }
          }
        } catch {
          // 장기 전망 실패 시 16일 정밀 예보만 표시
        }

        if (alive && rows.length > 0) {
          setDaily(rows);
          localStorage.setItem('dock_weather_daily_cache', JSON.stringify(rows));
        }

        if (data.hourly?.time) {
          const hRows: HourlyForecast[] = data.hourly.time.map((t: string, i: number) => ({
            time: t,
            date: t.slice(0, 10),
            hour: t.slice(11, 16),
            code: data.hourly.weather_code[i],
            temp: Math.round(data.hourly.temperature_2m[i]),
            windSpeed: Number((data.hourly.wind_speed_10m[i] ?? 0).toFixed(1)),
            windDir: data.hourly.wind_direction_10m[i] ?? 0,
            gust: Number((data.hourly.wind_gusts_10m[i] ?? 0).toFixed(1)),
            precipProb: data.hourly.precipitation_probability[i] ?? 0,
            precip: Number((data.hourly.precipitation[i] ?? 0).toFixed(1))
          }));
          setHourly(hRows);
        }
      } catch {
        // ignore transient error
      }
    };
    fetchWeather();
    const timer = setInterval(fetchWeather, 15 * 60 * 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [loc]);

  const updateLoc = (next: Loc) => {
    localStorage.setItem('dock_weather_loc', JSON.stringify(next));
    setLoc(next);
  };

  return { loc, current, daily, hourly, updateLoc };
}

export function WeatherRailBadge({ loc, current, onClick }: { loc: Loc; current: CurrentWeather | null; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title={`${loc.city} 날씨 자세히 보기`}
      style={{
        textAlign: 'center',
        fontSize: 11,
        padding: '6px 4px 8px',
        borderBottom: '1px solid rgba(255,255,255,0.14)',
        width: '100%',
        color: '#f9fafb'
      }}
    >
      <div style={{ fontSize: 10, color: '#d1d5db', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {loc.city}
      </div>
      <div style={{ fontSize: 20, lineHeight: 1.2 }}>{current ? weatherIcon(current.code) : '🌤️'}</div>
      <div style={{ fontWeight: 700 }}>{current ? `${current.temp}°` : '--'}</div>
      <div style={{ fontSize: 10, color: '#9ca3af' }}>{current ? `${current.windSpeed}m/s` : ''}</div>
    </button>
  );
}

export function WeatherTab({
  loc,
  current,
  daily,
  hourly,
  onChangeLoc
}: {
  loc: Loc;
  current: CurrentWeather | null;
  daily: DailyForecast[];
  hourly: HourlyForecast[];
  onChangeLoc: (next: Loc) => void;
}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [stepHours, setStepHours] = useState<1 | 3>(1);
  const [rangeDays, setRangeDays] = useState<7 | 16 | 30>(30);

  const searchCity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setStatus('검색 중...');
    try {
      const res = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query.trim())}&count=1&language=ko`
      );
      const data = await res.json();
      const first = data.results?.[0];
      if (!first) {
        setStatus('검색 결과 없음');
        return;
      }
      onChangeLoc({ city: first.name, lat: first.latitude, lon: first.longitude });
      setQuery('');
      setStatus('');
    } catch {
      setStatus('검색 오류');
    }
  };

  const detectCurrentLocation = async () => {
    setStatus('현재 위치 확인 중...');
    const fallbackByIp = async () => {
      try {
        const res = await fetch('https://get.geojs.io/v1/ip/geo.json');
        const data = await res.json();
        if (data.latitude && data.longitude) {
          onChangeLoc({
            city: data.city ? `${data.city}` : '현재 위치',
            lat: Number(data.latitude),
            lon: Number(data.longitude)
          });
          setStatus('');
          return;
        }
        setStatus('위치 확인 실패');
      } catch {
        setStatus('위치 확인 실패');
      }
    };

    if (!navigator.geolocation) {
      await fallbackByIp();
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        let city = '현재 위치';
        try {
          const rev = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&accept-language=ko`
          );
          const rdata = await rev.json();
          const addr = rdata.address || {};
          city = addr.city || addr.county || addr.town || addr.suburb || '현재 위치';
        } catch {
          // keep default
        }
        onChangeLoc({ city, lat, lon });
        setStatus('');
      },
      async () => {
        await fallbackByIp();
      },
      { timeout: 5000 }
    );
  };

  const visibleDaily = daily.slice(0, rangeDays);

  return (
    <div className="panel">
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <form onSubmit={searchCity} style={{ display: 'flex', gap: 6 }}>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="다른 지역 검색 (예: 서울, 인천)"
            style={{ flex: 1, fontSize: 12 }}
          />
          <button className="btn-primary" type="submit">변경</button>
        </form>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button
            type="button"
            onClick={detectCurrentLocation}
            style={{
              fontSize: 11,
              padding: '4px 10px',
              borderRadius: 999,
              background: 'var(--accent-soft)',
              color: 'var(--accent)',
              border: '1px solid var(--accent-border)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontWeight: 600
            }}
          >
            <LocateFixed size={12} /> 현재 위치
          </button>

          <button
            type="button"
            onClick={() => onChangeLoc(PAJU_LOC)}
            style={{
              fontSize: 11,
              padding: '4px 10px',
              borderRadius: 999,
              background: loc.city === PAJU_LOC.city ? 'var(--accent)' : '#f3f4f6',
              color: loc.city === PAJU_LOC.city ? '#fff' : '#374151',
              fontWeight: 600
            }}
          >
            파주시
          </button>

          {status && <span style={{ fontSize: 11, color: 'var(--accent)', marginLeft: 'auto' }}>{status}</span>}
        </div>
      </div>

      <div className="card" style={{ background: 'var(--accent-soft)', borderColor: 'var(--accent-border)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 700, fontSize: 14 }}>
              <MapPin size={15} color="var(--accent)" /> {loc.city}
            </div>
            <div style={{ fontSize: 28, fontWeight: 800, marginTop: 4 }}>
              {current ? `${current.temp}°C` : '--'}
              <span style={{ fontSize: 12, fontWeight: 500, marginLeft: 8, color: '#4b5563' }}>
                {current ? `${weatherText(current.code)} · 체감 ${current.apparent}°` : '불러오는 중'}
              </span>
            </div>
          </div>
          <div style={{ fontSize: 40 }}>{current ? weatherIcon(current.code) : '🌤️'}</div>
        </div>

        {current && (
          <div style={{ display: 'flex', gap: 14, marginTop: 10, fontSize: 12, color: '#374151' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Wind size={14} /> {windDirLabel(current.windDir)}풍 {current.windSpeed}m/s
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Droplets size={14} /> 강수 {current.precip}mm · 습도 {current.humidity}%
            </span>
          </div>
        )}
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
          <strong style={{ fontSize: 13 }}>한 달 날씨 예보 ({visibleDaily.length}일)</strong>
          <div style={{ display: 'flex', gap: 3 }}>
            {([7, 16, 30] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRangeDays(r)}
                style={{
                  fontSize: 10,
                  padding: '2px 7px',
                  borderRadius: 6,
                  fontWeight: 700,
                  background: rangeDays === r ? 'var(--accent)' : '#f3f4f6',
                  color: rangeDays === r ? '#fff' : '#4b5563'
                }}
              >
                {r === 30 ? '한달(30일)' : `${r}일`}
              </button>
            ))}
            <button
              onClick={() => setStepHours(stepHours === 1 ? 3 : 1)}
              style={{ fontSize: 10, padding: '2px 6px', borderRadius: 6, background: '#f3f4f6', color: '#4b5563', marginLeft: 2 }}
              title="시간별 간격 전환"
            >
              {stepHours}h
            </button>
          </div>
        </div>

        {visibleDaily.map((d, idx) => {
          const isOpen = expandedDate === d.date;
          const strongWind = d.windMax >= 8;
          const dayHours = hourly.filter((h, hi) => h.date === d.date && (stepHours === 1 || hi % 3 === 0));
          const showLongDivider = d.isLongRange && (idx === 0 || !visibleDaily[idx - 1]?.isLongRange);

          return (
            <div key={d.date}>
              {showLongDivider && (
                <div style={{ fontSize: 10, fontWeight: 700, color: '#6b7280', background: '#f3f4f6', padding: '4px 8px', borderRadius: 6, marginBottom: 4, marginTop: 2 }}>
                  📅 17~30일 장기 전망 (참고용 기온·강수 추세)
                </div>
              )}
              <div style={{ borderRadius: 8, overflow: 'hidden', border: isOpen ? '1px solid var(--accent-border)' : '1px solid transparent' }}>
                <button
                  onClick={() => dayHours.length > 0 && setExpandedDate(isOpen ? null : d.date)}
                  style={{
                    width: '100%',
                    display: 'grid',
                    gridTemplateColumns: '64px 24px 56px 1fr 56px 16px',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 11,
                    padding: '7px 8px',
                    background: isOpen ? 'var(--accent-soft)' : strongWind ? '#fef2f2' : d.isLongRange ? '#fcfcfd' : '#f9fafb',
                    whiteSpace: 'nowrap',
                    textAlign: 'left',
                    cursor: dayHours.length > 0 ? 'pointer' : 'default'
                  }}
                >
                  <span style={{ fontWeight: 700 }}>{weekdayLabel(d.date)}</span>
                  <span>{weatherIcon(d.code)}</span>
                  <span>{d.tMin}°/{d.tMax}°</span>
                  <span style={{ color: strongWind ? '#dc2626' : '#374151', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {d.isLongRange ? `풍속 ${d.windMax}m/s` : `${d.windMax}m/s (돌풍 ${d.gustMax})`}
                  </span>
                  <span style={{ textAlign: 'right', color: 'var(--accent)', fontWeight: 600 }}>
                    {d.precipProb}%{d.precipSum > 0 ? ` ${d.precipSum}mm` : ''}
                  </span>
                  <span style={{ color: '#9ca3af', display: 'flex', justifyContent: 'flex-end' }}>
                    {dayHours.length > 0 ? (isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />) : null}
                  </span>
                </button>

                {isOpen && dayHours.length > 0 && (
                  <div style={{ background: '#ffffff', padding: '6px 8px', maxHeight: 240, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 3 }}>
                    {dayHours.map((h) => (
                      <div
                        key={h.time}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '44px 22px 38px 1fr 66px',
                          alignItems: 'center',
                          fontSize: 11,
                          padding: '3px 4px',
                          borderBottom: '1px solid #f3f4f6',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        <span style={{ fontWeight: 600, color: '#374151' }}>{h.hour}</span>
                        <span>{weatherIcon(h.code)}</span>
                        <span style={{ fontWeight: 700 }}>{h.temp}°</span>
                        <span style={{ color: h.windSpeed >= 8 ? '#dc2626' : '#4b5563' }}>
                          {windDirLabel(h.windDir)} {h.windSpeed}m/s (돌풍 {h.gust})
                        </span>
                        <span style={{ textAlign: 'right', color: 'var(--accent)' }}>
                          {h.precipProb}%{h.precip > 0 ? ` ${h.precip}mm` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
