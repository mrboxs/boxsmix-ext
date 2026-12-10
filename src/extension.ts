import './playback/bootstrap.ts'
import { startBoxsmix } from './library/bootstrap.ts'
import { runBoxsmix } from './library/runtime.ts'

startBoxsmix(runBoxsmix)
