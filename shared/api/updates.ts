const github = 'https://api.github.com/repos/mrboxs/boxsmix-ext'
export const updateSources = {
	latest: github + '/releases/latest',
	history:
		github + '/commits?sha=marketplace&path=dist%2Fboxsmix.js&per_page=15',
}
export type UpdateFeed = keyof typeof updateSources

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function stableRelease(data: unknown) {
	if (
		!record(data) ||
		typeof data.tag_name !== 'string' ||
		!/^v?\d+\.\d+\.\d+$/.test(data.tag_name) ||
		data.draft ||
		data.prerelease
	) {
		return
	}
	const asset: unknown = Array.isArray(data.assets)
		? data.assets.find(
				(item: unknown) =>
					record(item) &&
					item.name === 'boxsmix.js' &&
					item.state === 'uploaded'
			)
		: undefined
	const digest =
		record(asset) &&
		typeof asset.digest === 'string' &&
		/^sha256:[a-f0-9]{64}$/.test(asset.digest)
			? asset.digest
			: undefined
	return {
		tag_name: data.tag_name,
		assets: asset ? [{ name: 'boxsmix.js', state: 'uploaded', digest }] : [],
	}
}

export function updateCommits(data: unknown) {
	if (!Array.isArray(data)) return
	const commits = []
	for (const row of data.slice(0, 15)) {
		if (
			!record(row) ||
			typeof row.sha !== 'string' ||
			!/^[a-f0-9]{40}$/.test(row.sha) ||
			!record(row.commit) ||
			typeof row.commit.message !== 'string' ||
			!record(row.commit.author) ||
			typeof row.commit.author.date !== 'string' ||
			!Number.isFinite(Date.parse(row.commit.author.date))
		) {
			return
		}
		commits.push({
			sha: row.sha,
			commit: {
				message: row.commit.message,
				author: { date: row.commit.author.date },
			},
		})
	}
	return commits
}
