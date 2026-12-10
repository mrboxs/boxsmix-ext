import { flameSvg } from '../icons.ts'

const partyIconSvg = `<svg viewBox="21 0 512 512" width="95%" height="95%" fill="currentColor"><path d="M337.329,83.426c4.776-8.208,7.714-17.614,7.714-27.774C345.043,24.968,320.076,0,289.391,0s-55.652,24.968-55.652,55.652c0,10.16,2.938,19.566,7.714,27.774C144.795,105.331,72.348,191.767,72.348,294.957C72.348,414.635,169.712,512,289.391,512s217.043-97.365,217.043-217.043C506.435,191.767,433.988,105.331,337.329,83.426zM352.701,178.087h-46.614v-62.325C323.399,124.578,340.243,146.489,352.701,178.087zM126.013,211.478h55.21c-4.532,20.736-7.335,43.193-8.262,66.783h-66.376C108.75,254.378,115.557,231.858,126.013,211.478zM126.012,378.435c-10.455-20.38-17.262-42.9-19.427-66.783h66.376c0.927,23.59,3.73,46.047,8.261,66.783H126.012zM147.834,411.826h42.673c6.47,19.102,14.432,36.195,23.729,50.524C188.414,450.708,165.677,433.398,147.834,411.826zM272.696,474.151c-17.312-8.816-34.156-30.727-46.614-62.325h46.614V474.151zM272.696,278.261h-66.36c1.043-24.363,4.353-46.755,9.275-66.783h57.085V278.261zM272.696,178.087h-46.614c12.458-31.598,29.302-53.508,46.614-62.325V178.087zM289.391,77.913c-12.277,0-22.261-9.984-22.261-22.261c0-12.277,9.984-22.261,22.261-22.261s22.261,9.984,22.261,22.261C311.652,67.929,301.668,77.913,289.391,77.913zM306.087,474.151v-62.325h46.614C340.243,443.424,323.399,465.335,306.087,474.151zM363.172,378.435h-57.085v-66.783h66.36C371.404,336.016,368.094,358.407,363.172,378.435zM306.087,278.261v-66.783h57.085c4.923,20.028,8.232,42.419,9.275,66.783H306.087zM364.545,127.563c25.824,11.642,48.561,28.953,66.403,50.524h-42.674C381.804,158.985,373.842,141.892,364.545,127.563zM397.559,378.435c4.532-20.736,7.335-43.193,8.262-66.783h66.376c-2.165,23.883-8.972,46.403-19.428,66.783H397.559zM89.044,77.913H72.348V61.217c0-9.223-7.473-16.696-16.696-16.696c-9.223,0-16.696,7.473-16.696,16.696v16.696H22.261c-9.223,0-16.696,7.473-16.696,16.696s7.473,16.696,16.696,16.696h16.696V128c0,9.223,7.473,16.696,16.696,16.696c9.223,0,16.696-7.473,16.696-16.696v-16.696h16.696c9.223,0,16.696-7.473,16.696-16.696S98.266,77.913,89.044,77.913z"/></svg>`

const focusIconSvg = `<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none"><g stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="16" y="12" width="4" height="7" rx="2" fill="currentColor"/><rect x="4" y="12" width="4" height="7" rx="2" fill="currentColor"/><path d="M20 16v-3C20 10.6131 19.1571 8.32387 17.6569 6.63604 16.1566 4.94821 14.1217 4 12 4 9.87827 4 7.84344 4.94821 6.34315 6.63604 4.84286 8.32387 4 10.6131 4 13v3"/></g></svg>`

const chillIconSvg = `<svg viewBox="0 0 24 24" width="95%" height="95%" fill="currentColor"><rect x="4" y="5" width="16" height="9" rx="2"/><rect x="2" y="12" width="20" height="5" rx="1.5"/><path d="M5 17v2a1 1 0 0 0 2 0v-2zm12 0v2a1 1 0 0 0 2 0v-2z"/></svg>`

const driveIconSvg = `<svg viewBox="0 0 24 24" width="100%" height="100%" fill="currentColor"><path d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z"/></svg>`

const morningIconSvg = `<svg viewBox="-1.5 0 24 24" width="95%" height="95%" fill="currentColor"><path fill-rule="evenodd" clip-rule="evenodd" d="M14.032 5H5.96802C5.52939 4.99999 5.15087 4.99998 4.83762 5.02135C4.50779 5.04386 4.17788 5.09336 3.85195 5.22836C3.11687 5.53285 2.53285 6.11687 2.22836 6.85195C2.09336 7.17788 2.04386 7.50779 2.02135 7.83762C1.99998 8.15087 1.99999 8.52934 2 8.96797V15.6667C2 17.7784 2.16809 19.6089 3.56583 20.7366C4.24347 21.2833 5.11558 21.5861 6.14322 21.7617C7.17262 21.9377 8.44648 22 10 22C11.5535 22 12.8274 21.9377 13.8568 21.7617C14.8844 21.5861 15.7565 21.2833 16.4342 20.7366C17.528 19.8541 17.8688 18.5412 17.9652 17H19C20.6569 17 22 15.6569 22 14V11C22 9.34315 20.6569 8 19 8H17.9877C17.9852 7.94407 17.9822 7.88994 17.9787 7.83762C17.9561 7.50779 17.9066 7.17788 17.7716 6.85195C17.4672 6.11687 16.8831 5.53285 16.1481 5.22836C15.8221 5.09336 15.4922 5.04386 15.1624 5.02135C14.8491 4.99998 14.4706 4.99999 14.032 5ZM18 10V15H19C19.5523 15 20 14.5523 20 14V11C20 10.4477 19.5523 10 19 10H18Z"/></svg>`

const gamingIconSvg = `<svg viewBox="0 0 24 24" width="95%" height="95%" fill="currentColor"><path d="M21.986 9.74a3.193 3.193 0 0 0-.008-.088A5.003 5.003 0 0 0 17 5H7a4.97 4.97 0 0 0-4.987 4.737c-.01.079-.013.161-.013.253v6.51c0 .925.373 1.828 1.022 2.476A3.524 3.524 0 0 0 5.5 20c1.8 0 2.504-1 3.5-3 .146-.292.992-2 3-2 1.996 0 2.853 1.707 3 2 1.004 2 1.7 3 3.5 3 .925 0 1.828-.373 2.476-1.022A3.524 3.524 0 0 0 22 16.5V10c0-.095-.004-.18-.014-.26zM7 12.031a2 2 0 1 1-.001-3.999A2 2 0 0 1 7 12.031zm10-5a1 1 0 1 1 0 2 1 1 0 1 1 0-2zm-2 4a1 1 0 1 1 0-2 1 1 0 1 1 0 2zm2 2a1 1 0 1 1 0-2 1 1 0 1 1 0 2zm2-2a1 1 0 1 1 0-2 1 1 0 1 1 0 2z"/></svg>`

const rainyIconSvg = `<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none"><path fill-rule="evenodd" d="M6 14H18C19.6569 14 21 12.6569 21 11 21 9.34315 19.6569 8 18 8 17.36 8 16.826 7.53873 16.5639 6.95481 15.7822 5.21307 14.0328 4 12 4 9.96722 4 8.21776 5.21308 7.43606 6.95481 7.17399 7.53873 6.64004 8 6 8 4.34315 8 3 9.34315 3 11 3 12.6569 4.34315 14 6 14Z" fill="currentColor"/><path d="M12 19V17M17 20V17M7 21V17" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`

const pregameIconSvg = `<svg viewBox="0 -64 640 640" width="95%" height="95%" fill="currentColor"><path d="M639.4 433.6c-8.4-20.4-31.8-30.1-52.2-21.6l-22.1 9.2-38.7-101.9c47.9-35 64.8-100.3 34.5-152.8L474.3 16c-8-13.9-25.1-19.7-40-13.6L320 49.8 205.7 2.4c-14.9-6.2-32-.3-40 13.6L79.1 166.5C48.9 219 65.7 284.3 113.6 319.2L74.9 421.1l-22.1-9.2c-20.4-8.5-43.7 1.2-52.2 21.6-1.7 4.1.2 8.8 4.3 10.5l162.3 67.4c4.1 1.7 8.7-.2 10.4-4.3 8.4-20.4-1.2-43.8-21.6-52.3l-22.1-9.2L173.3 342c4.4.5 8.8 1.3 13.1 1.3 51.7 0 99.4-33.1 113.4-85.3l20.2-75.4 20.2 75.4c14 52.2 61.7 85.3 113.4 85.3 4.3 0 8.7-.8 13.1-1.3L506 445.6l-22.1 9.2c-20.4 8.5-30.1 31.9-21.6 52.3 1.7 4.1 6.4 6 10.4 4.3L635.1 444c4-1.7 6-6.3 4.3-10.4zM275.9 162.1l-112.1-46.5 36.5-63.4 94.5 39.2-18.9 70.7zm88.2 0l-18.9-70.7 94.5-39.2 36.5 63.4-112.1 46.5z"/></svg>`

export const VIBE_DEFS = [
	{
		id: 'workout',
		label: 'Hype / Adrenaline',
		icon: flameSvg,
		color: '#D16666',
		desc: 'High energy, fast tempo, and a heavy beat to get your adrenaline pumping and keep you energized.',
		long_desc:
			'Focuses on high energy, fast tempos, and strong rhythmic elements. Tracks with heavy beats and intense drops perfect for feeling unstoppable, powering through tasks, or intense exercise.',
	},
	{
		id: 'party',
		label: 'Party / Dance',
		icon: partyIconSvg,
		color: '#D4B856',
		desc: 'Highly danceable, upbeat, and positive tracks perfectly picked to energize a room or boost your mood.',
		long_desc:
			'Highly danceable and always upbeat tracks. Features high valence (happiness) and steady beats to keep the energy high and the vibes entirely positive.',
	},
	{
		id: 'focus',
		label: 'Focus / Study',
		icon: focusIconSvg,
		color: '#9B5DE5',
		desc: 'Instrumental, calm, and steady background tracks designed to help you concentrate without distractions.',
		long_desc:
			'Instrumental-heavy or low-speech tracks with steady, non-distracting energy. Avoids sudden loud changes to maintain a calm, focused environment.',
	},
	{
		id: 'chill',
		label: 'Chill / Relax',
		icon: chillIconSvg,
		color: '#60B080',
		desc: 'Gentle, acoustic-leaning, and relaxed tracks creating a peaceful atmosphere to comfortably wind down to.',
		long_desc:
			'Low energy, gentle, and relaxing tracks. Often features acoustic elements or soft synths with a positive, pleasant feel to help you comfortably wind down.',
	},
	{
		id: 'drive',
		label: 'Late Night Drive',
		icon: driveIconSvg,
		color: '#6090C0',
		desc: 'Moderate energy with a steady, rhythmic beat perfect for long drives or night-time focus.',
		long_desc:
			'Moderate, steady energy with a consistent beat. Perfectly balances focus and relaxation for long, late-night drives without being too intense.',
	},
	{
		id: 'morning',
		label: 'Morning Coffee',
		icon: morningIconSvg,
		color: '#E28743',
		desc: 'Positive, mild-tempo, and warm acoustic-friendly vibes to gently lift your spirits.',
		long_desc:
			'Mild-tempo, acoustic-friendly tracks with high valence. Creates a warm, positive, and gentle atmosphere to start your day off right or instantly lift your mood.',
	},
	{
		id: 'gaming',
		label: 'Gaming / Cyber',
		icon: gamingIconSvg,
		color: '#00F0FF',
		desc: 'Fast-paced, electronic-heavy, and intense tracks built for highly competitive or immersive gaming sessions.',
		long_desc:
			'Fast-paced, electronic-heavy, and immersive. Features high intensity and synthetic beats, built for competitive matches or deep cyber/sci-fi sessions.',
	},
	{
		id: 'rainy',
		label: 'Rainy / Melancholy',
		icon: rainyIconSvg,
		color: '#4A6FA5',
		desc: 'Sad, slow-tempo, and moody tracks ideal for quiet, thoughtful moments or a grey day.',
		long_desc:
			'Low energy combined with low valence. Moody, sad, and thoughtful tracks ideal for quiet moments or staying indoors on a rainy day.',
	},
	{
		id: 'pregame',
		label: 'Festival / Anthem',
		icon: pregameIconSvg,
		color: '#F15BB5',
		desc: 'Very high energy and highly danceable tracks with massive drops designed to bring pure excitement.',
		long_desc:
			'Very high energy and highly danceable. Build-up hype tracks with massive drops and driving beats designed to bring pure joy, excitement, and festival-level energy.',
	},
] as const

export type VibeId = (typeof VIBE_DEFS)[number]['id']
