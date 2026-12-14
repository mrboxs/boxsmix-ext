export function spotifyImageUrl(url: string) {
	return url.startsWith('spotify:image:')
		? `https://i.scdn.co/image/${url.split(':')[2]}`
		: url
}
