import './playback/bootstrap.ts'
import { startBoxsmix } from './library/bootstrap.ts'
import { initializeLibrary } from './library/initialize.ts'

startBoxsmix(initializeLibrary)
