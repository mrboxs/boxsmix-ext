import { defineMiddleware } from 'void'
import worker from '../worker.mjs'

export default defineMiddleware((context, next) => {
	if (context.req.path.startsWith('/__void/')) return next()
	return worker.fetch(context.req.raw, context.env)
})
