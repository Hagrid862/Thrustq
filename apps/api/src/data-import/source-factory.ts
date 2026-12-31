import { Inject, Injectable } from '@nestjs/common';
import type { ImportSourceKind } from '@thrustq/shared/data-import';
import { GithubSource } from './github-source.js';
import { LinearSource } from './linear-source.js';
import type { SourceClient } from './source.js';
import { type Fetch, type HttpOptions, IMPORT_FETCH } from './source-http.js';

/** The client of a source for one token. The tests replace the `fetch` it is given. */
@Injectable()
export class SourceFactory {
  constructor(@Inject(IMPORT_FETCH) private readonly fetch: Fetch) {}

  make(
    source: ImportSourceKind,
    token: string,
    options: Pick<HttpOptions, 'maxWaitMs' | 'attempts' | 'signal'>,
  ): SourceClient {
    const http: HttpOptions = { fetch: this.fetch, ...options };
    return source === 'github' ? new GithubSource(token, http) : new LinearSource(token, http);
  }
}
