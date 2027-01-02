import { type CanActivate, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { CONFIG, type Config } from '../config/config.js';

/**
 * The server's switch of the GitHub App (`GITHUB_APP`, docs/guides/github-app.md): unless it is on, every route of the
 * app answers as one that is not there. Each controller of the module uses it.
 */
@Injectable()
export class GithubAppEnabled implements CanActivate {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  canActivate(): boolean {
    if (this.config.GITHUB_APP !== 'on') throw new NotFoundException();
    return true;
  }
}
