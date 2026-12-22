// The weather outside, from Open-Meteo.
//
// The first guess is the city in your time zone's name, which needs no permission and can be
// a long way off, so it always says which city it means. Your real location is only asked for
// when you click the button, and it's rounded to about 10 km before it goes anywhere.

const weather = (() => {
    const KEY = 'weather';
    const FRESH = 15 * 60 * 1000;
    // Some browsers still use a zone's old name, and the city search doesn't
    const RENAMED = { Calcutta: 'Kolkata', Saigon: 'Ho Chi Minh City', Katmandu: 'Kathmandu', Rangoon: 'Yangon', Kiev: 'Kyiv' };
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
    // Plenty of people outside America have their browser in American English
    const fahrenheit = /^(America|Pacific|US)\//.test(zone) && ['US', 'BS', 'BZ', 'KY', 'LR', 'PW'].includes(new Intl.Locale(navigator.language).maximize().region);
    const each = (name, f) => document.querySelectorAll(`[data-wx="${name}"]`).forEach(f);
    const text = (name, value) => each(name, (el) => { el.textContent = value; });

    let place = null;  // { lat, lon, name }, with no name for your real location
    let report = null;
    let at = 0;
    let busy = false;
    try {
        const was = JSON.parse(localStorage.getItem(KEY));
        if (was.zone === zone) ({ place, report, at } = was); // you've travelled otherwise
    } catch { /* first visit */ }

    // Open-Meteo sends WMO weather codes
    function describe(code, day) {
        if (code === 0) return ['Clear', day ? 'sunny' : 'clear_night'];
        if (code <= 2) return [code === 1 ? 'Mostly clear' : 'Partly cloudy', day ? 'partly_cloudy_day' : 'partly_cloudy_night'];
        if (code === 3) return ['Overcast', 'cloud'];
        if (code <= 48) return ['Fog', 'foggy'];
        if (code <= 57) return ['Drizzle', 'rainy'];
        if (code <= 67) return ['Rain', 'rainy'];
        if (code <= 77) return ['Snow', 'weather_snowy'];
        if (code <= 82) return ['Showers', 'rainy'];
        if (code <= 86) return ['Snow showers', 'weather_snowy'];
        return ['Thunderstorm', 'thunderstorm'];
    }
    const deg = (c) => `${Math.round(fahrenheit ? c * 9 / 5 + 32 : c)}°`;

    function draw() {
        document.querySelectorAll('[data-wx-box]').forEach((el) => { el.hidden = !report; });
        document.getElementById('locate').hidden = Boolean(place && !place.name);
        if (!report) return;
        const [words, icon] = describe(report.code, report.day);
        text('icon', icon);
        text('temp', deg(report.temp));
        text('desc', place.name ? `${words} in ${place.name}` : `${words} near you`);
        text('range', `High ${deg(report.high)}, low ${deg(report.low)}`);
        text('feels', `, feels like ${deg(report.feels)}`);
    }

    async function get(url) {
        const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) throw new Error(`weather: ${res.status}`);
        return res.json();
    }

    async function guess() {
        if (!zone.includes('/') || zone.startsWith('Etc/')) return null;
        const last = zone.split('/').pop().replaceAll('_', ' ');
        const name = RENAMED[last] ?? last;
        const { results = [] } = await get(`https://geocoding-api.open-meteo.com/v1/search?count=10&name=${encodeURIComponent(name)}`);
        const sameZone = (tz) => { try { return new Intl.DateTimeFormat('en', { timeZone: tz }).resolvedOptions().timeZone === zone; } catch { return false; } };
        const city = results.find((r) => sameZone(r.timezone));
        return city ? { lat: city.latitude, lon: city.longitude, name: city.name } : null;
    }

    async function load(force) {
        if (busy || (!force && report?.rise !== undefined && Date.now() - at < FRESH)) return;
        busy = true;
        try {
            place ??= await guess();
            if (!place) return;
            const { current, daily } = await get(`https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m,apparent_temperature,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min,sunrise,sunset&timeformat=unixtime&timezone=auto&forecast_days=1`);
            report = {
                temp: current.temperature_2m, feels: current.apparent_temperature, code: current.weather_code, day: Boolean(current.is_day),
                high: daily.temperature_2m_max[0], low: daily.temperature_2m_min[0],
                rise: daily.sunrise[0], set: daily.sunset[0],
            };
            at = Date.now();
            try { localStorage.setItem(KEY, JSON.stringify({ zone, place, report, at })); } catch { /* lasts until reload */ }
        } catch { /* offline: whatever was there stays */ } finally {
            busy = false;
            draw();
            sun();
        }
    }
    // The night light follows it
    function sun() { if (report?.set > report?.rise) desktop.sun(report.rise * 1000, report.set * 1000); }

    const button = document.getElementById('locate');
    const say = (words) => { document.getElementById('locate-text').textContent = words; };
    button.addEventListener('click', () => {
        if (!navigator.geolocation) { say('This browser can’t share a location'); return; }
        say('Looking...');
        navigator.geolocation.getCurrentPosition(({ coords }) => {
            place = { lat: Number(coords.latitude.toFixed(1)), lon: Number(coords.longitude.toFixed(1)) };
            load(true).then(() => say('Use my location'));
        }, (e) => say(e.code === 1 ? 'Location is blocked for this site' : 'Couldn’t find you. Try again'), { maximumAge: 3600000, timeout: 15000 });
    });

    draw();
    sun();
    load();
    setInterval(() => { if (!document.hidden) load(); }, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
})();
