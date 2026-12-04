import { defineScheduled } from 'void'
import worker from '../worker.mjs'

export const cron = '17 * * * *'
export default defineScheduled((controller, env) =>
	worker.scheduled(controller, env)
)
