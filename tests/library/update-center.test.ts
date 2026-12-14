import { expect, test } from 'vite-plus/test'
import { readRelease } from '../../src/library/settings-backup/update-center.ts'

test('compares stable release numbers numerically and only trusts the uploaded Boxsmix asset', () => {
	const digest = 'ab'.repeat(32)
	const data = {
		tag_name: 'v0.1.10',
		assets: [
			{ name: 'other.js', state: 'uploaded' },
			{ name: 'boxsmix.js', state: 'uploaded', digest: 'sha256:' + digest },
		],
	}
	expect(readRelease(data, '0.1.9')).toMatchObject({
		available: true,
		download: true,
		digest,
	})
	expect(readRelease(data, '0.1.10')?.available).toBe(false)
	expect(readRelease(data, '0.2.0')?.available).toBe(false)
	expect(
		readRelease(
			{ ...data, assets: [{ name: 'boxsmix.js', state: 'open' }] },
			'0.1.9'
		)
	).toMatchObject({ download: false, digest: undefined })
	expect(readRelease({ ...data, prerelease: true }, '0.1.9')).toBeUndefined()
	expect(
		readRelease({ ...data, tag_name: 'v0.1.10-beta' }, '0.1.9')
	).toBeUndefined()
})
