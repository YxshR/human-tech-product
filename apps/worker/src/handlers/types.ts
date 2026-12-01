import type { JobRunner } from '@convoy/jobs';
import type { FileStorage } from '@convoy/storage';
import type { Mailer } from '../mailer';

export interface Deps { mailer: Mailer; storage: FileStorage; webBaseUrl: string }
export type Register = (runner: JobRunner, deps: Deps) => JobRunner;
