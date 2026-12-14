import { defineEnv, string } from 'void/env'

export default defineEnv({
	BOXSMIX_GITHUB_TOKEN: string().optional(),
})
