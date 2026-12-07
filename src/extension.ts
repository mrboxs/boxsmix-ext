import './playback/bootstrap.ts'
import { startBoxsmix } from './library/bootstrap.ts'
import { runBoxsmix } from './library/legacy/runtime.ts'

startBoxsmix(runBoxsmix)
