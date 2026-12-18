# Changelog

Releases up to v0.6.0, and notes written before the switch to generated changelogs, are in [changelog/HISTORY.md](changelog/HISTORY.md).

## [0.16.1](https://github.com/xtr-dev/payload-mailing/compare/v0.16.0...v0.16.1) - 2026-12-18

### Fixes
- keep links in the template preview from loading inside the frame ([#241](https://github.com/xtr-dev/payload-mailing/issues/241)) ([758a9e8](https://github.com/xtr-dev/payload-mailing/commit/758a9e895b2e6cb943957396921640c5b15144fa))
- log the logger's own level at debug instead of info ([#239](https://github.com/xtr-dev/payload-mailing/issues/239)) ([867faac](https://github.com/xtr-dev/payload-mailing/commit/867faac6ce15b5e76b0db0b83951c9f4d6164ead))
- return the queued job of a created email in the shape its depth asks for ([#242](https://github.com/xtr-dev/payload-mailing/issues/242)) ([fb51e8e](https://github.com/xtr-dev/payload-mailing/commit/fb51e8e1fe48493e91db18b1edbe2226be98d44e))
- accept comma-separated to, cc and bcc in the schedule-email task ([#240](https://github.com/xtr-dev/payload-mailing/issues/240)) ([fdddf04](https://github.com/xtr-dev/payload-mailing/commit/fdddf04c0a52232392edde99fa956b7056c4543e))

### Other
- **deps:** move @xtr-dev/payload-tx to ^0.3.0 ([#244](https://github.com/xtr-dev/payload-mailing/issues/244)) ([905c254](https://github.com/xtr-dev/payload-mailing/commit/905c25452bed2abe1683e1186ef8d579bb78aed0))
- run the Playwright spec dev/e2e.spec.ts ([#243](https://github.com/xtr-dev/payload-mailing/issues/243)) ([ac22e9e](https://github.com/xtr-dev/payload-mailing/commit/ac22e9e777c361a3de45bb3327a9969118c39afe))
- name the 0.16.0 section in the upgrade guide ([#238](https://github.com/xtr-dev/payload-mailing/issues/238)) ([734275b](https://github.com/xtr-dev/payload-mailing/commit/734275b9beaa85fca815487cffc8792cb90de370))
- **deps-dev:** bump @playwright/test from 1.65.2 to 1.66.0 in the development group across 1 directory ([#226](https://github.com/xtr-dev/payload-mailing/issues/226)) ([b88a828](https://github.com/xtr-dev/payload-mailing/commit/b88a82809dc54644ac20fc9b855b4a5d2a52c381))
- pin the upgrade test to the v1 tag of the shared workflows ([#237](https://github.com/xtr-dev/payload-mailing/issues/237)) ([fdbece9](https://github.com/xtr-dev/payload-mailing/commit/fdbece9cac553fce9600bbbfdfa60fab6df2900d))
- run the shared upgrade test ([#236](https://github.com/xtr-dev/payload-mailing/issues/236)) ([1796a4b](https://github.com/xtr-dev/payload-mailing/commit/1796a4b158e3b0f0a09eebeecf2665b01a621dde))
- **deps-dev:** force mongodb 7.10.0 and bson 7.3.4 in the dev tree ([#235](https://github.com/xtr-dev/payload-mailing/issues/235)) ([1f90922](https://github.com/xtr-dev/payload-mailing/commit/1f90922ef05b5ac0d2821fce43b76ae8d9d68dbd))

## [0.16.0](https://github.com/xtr-dev/payload-mailing/compare/v0.15.0...v0.16.0) - 2026-12-15

### Features
- variable schemas per template slug ([#231](https://github.com/xtr-dev/payload-mailing/issues/231)) ([afd358d](https://github.com/xtr-dev/payload-mailing/commit/afd358dd21da56d90af4c7d1c60312507c2fb724))

### Fixes
- inherited object members are not template variables ([#234](https://github.com/xtr-dev/payload-mailing/issues/234)) ([ef4103f](https://github.com/xtr-dev/payload-mailing/commit/ef4103f6eb0c031d7d9b5be9ee685edfd0a09641))
- nested shape for dotted schema names, and review fixes ([#233](https://github.com/xtr-dev/payload-mailing/issues/233)) ([6973ee0](https://github.com/xtr-dev/payload-mailing/commit/6973ee0a0e84d83a22e5e276b3ce21ab0041a7a1))
- templates can no longer read files on the server ([#232](https://github.com/xtr-dev/payload-mailing/issues/232)) ([7e5b5bb](https://github.com/xtr-dev/payload-mailing/commit/7e5b5bb4f0822d7675961b6cd01c2409a92695b7))

### Other
- name both schema-changing versions ([#230](https://github.com/xtr-dev/payload-mailing/issues/230)) ([34ea181](https://github.com/xtr-dev/payload-mailing/commit/34ea181d84b405ef86b3bbd484ce4076c4519b88))
- plainer wording, shorter paragraphs, no contractions ([#229](https://github.com/xtr-dev/payload-mailing/issues/229)) ([1749cd2](https://github.com/xtr-dev/payload-mailing/commit/1749cd211b9b23078c031d0f334d515bb4d5d5a7))
- add a Works with section to the README ([#228](https://github.com/xtr-dev/payload-mailing/issues/228)) ([96bf7c3](https://github.com/xtr-dev/payload-mailing/commit/96bf7c36264ff48003d020937ff368a877add6e4))
- link the Kiln live demo ([#227](https://github.com/xtr-dev/payload-mailing/issues/227)) ([59ff3bc](https://github.com/xtr-dev/payload-mailing/commit/59ff3bca94f211d74122587893fb388c2a513b62))

## [0.15.0](https://github.com/xtr-dev/payload-mailing/compare/v0.14.1...v0.15.0) - 2026-12-14

### Breaking
- require Node.js ^22.23.5, ^24.22.3 or >=26.13.1 ([#222](https://github.com/xtr-dev/payload-mailing/issues/222)) ([7225583](https://github.com/xtr-dev/payload-mailing/commit/7225583025a419386e27701eab825f822f5f5ecd))

### Other
- name the 0.15.0 section in the upgrade guide ([#225](https://github.com/xtr-dev/payload-mailing/issues/225)) ([7ffd4ba](https://github.com/xtr-dev/payload-mailing/commit/7ffd4ba9742d202890f41bcc7546f6088d118323))
- **deps-dev:** move to cross-env 10 ([#224](https://github.com/xtr-dev/payload-mailing/issues/224)) ([9796697](https://github.com/xtr-dev/payload-mailing/commit/9796697e9f98065f3958f8544b000b471b639c41))
- **deps-dev:** bump the development group across 1 directory with 4 updates ([#221](https://github.com/xtr-dev/payload-mailing/issues/221)) ([a346fd0](https://github.com/xtr-dev/payload-mailing/commit/a346fd0d1403c4ab8d0dbddb5d69441cf45dc784))
- **deps-dev:** bump vite-tsconfig-paths from 5.1.4 to 6.1.1 ([#215](https://github.com/xtr-dev/payload-mailing/issues/215)) ([1b76290](https://github.com/xtr-dev/payload-mailing/commit/1b76290d37327aa354352df8591c31c869399d21))
- **deps-dev:** move to vitest 5 ([#223](https://github.com/xtr-dev/payload-mailing/issues/223)) ([b61a8de](https://github.com/xtr-dev/payload-mailing/commit/b61a8de574b9d9ea0834f0163ad79b27fe955713))
- **deps:** bump liquidjs from 10.30.1 to 10.31.0 ([#220](https://github.com/xtr-dev/payload-mailing/issues/220)) ([7b4952f](https://github.com/xtr-dev/payload-mailing/commit/7b4952f2bc8ff0e5ed890901ff0e1b6813c10d14))
- run CI on Node 22 and ignore majors that cannot land yet ([#219](https://github.com/xtr-dev/payload-mailing/issues/219)) ([896e378](https://github.com/xtr-dev/payload-mailing/commit/896e378eb6c4936810ff562ff20a1bce0c01d7a0))
- **deps:** bump the actions group across 1 directory with 3 updates ([#212](https://github.com/xtr-dev/payload-mailing/issues/212)) ([57a847a](https://github.com/xtr-dev/payload-mailing/commit/57a847a65a0a773eee285cd89f305b01443e3e12))

## [0.14.1](https://github.com/xtr-dev/payload-mailing/compare/v0.14.0...v0.14.1) - 2026-12-13

### Fixes
- escape backslashes in a sender display name ([#211](https://github.com/xtr-dev/payload-mailing/issues/211)) ([9d75ba4](https://github.com/xtr-dev/payload-mailing/commit/9d75ba43e69520ba61b6f768e70410990e01d1b2))

### Other
- leave Payload version updates out of Dependabot ([#216](https://github.com/xtr-dev/payload-mailing/issues/216)) ([275f458](https://github.com/xtr-dev/payload-mailing/commit/275f4586ae5d8a6d4f8c6ba46a3910413d904826))
- **deps:** clear the open Dependabot alerts on development dependencies ([#210](https://github.com/xtr-dev/payload-mailing/issues/210)) ([cd6eccc](https://github.com/xtr-dev/payload-mailing/commit/cd6ecccd301da609de8e70b1feb069fb1d1435f5))
- limit the PR workflow's token permissions and add a Dependabot configuration ([#209](https://github.com/xtr-dev/payload-mailing/issues/209)) ([22d6e76](https://github.com/xtr-dev/payload-mailing/commit/22d6e76bb18f8a0ade18261c56bdd98c7103fdc1))

## [0.14.0](https://github.com/xtr-dev/payload-mailing/compare/v0.13.0...v0.14.0) - 2026-12-13

### Breaking
- check the addresses of an email that is created without sendEmail ([#205](https://github.com/xtr-dev/payload-mailing/issues/205)) ([f3f821d](https://github.com/xtr-dev/payload-mailing/commit/f3f821d026c75e0c7b81726b9c1fb2a45346e2c3))
- look up the jobs of an email when it is read ([#204](https://github.com/xtr-dev/payload-mailing/issues/204)) ([f11cf67](https://github.com/xtr-dev/payload-mailing/commit/f11cf67dec35bb7f4279654a4a813d4bd02b031a))

### Fixes
- show the jobs of an email without requesting payload-jobs ([#207](https://github.com/xtr-dev/payload-mailing/issues/207)) ([31b189c](https://github.com/xtr-dev/payload-mailing/commit/31b189c7190b4f5de229c56cd7652b99ef1b36ce))
- show recipients as addresses in the emails list ([#206](https://github.com/xtr-dev/payload-mailing/issues/206)) ([326e01f](https://github.com/xtr-dev/payload-mailing/commit/326e01fcdd5b5431fdeb693e415966ceccfd78e8))

### Other
- name the 0.14.0 section in the upgrade guide ([#208](https://github.com/xtr-dev/payload-mailing/issues/208)) ([d067060](https://github.com/xtr-dev/payload-mailing/commit/d067060b58021ace577e5f4eb5fa4d1272fe1610))

## [0.13.0](https://github.com/xtr-dev/payload-mailing/compare/v0.12.0...v0.13.0) - 2026-12-12

### Breaking
- remove five leftover public exports ([#200](https://github.com/xtr-dev/payload-mailing/issues/200)) ([6069e69](https://github.com/xtr-dev/payload-mailing/commit/6069e69e83e39fb221f0c4f4d04be6ae9dfb63d2))

### Fixes
- stop publishing declaration maps that point at unpublished sources ([#201](https://github.com/xtr-dev/payload-mailing/issues/201)) ([da3c915](https://github.com/xtr-dev/payload-mailing/commit/da3c915e896b5ba064589f962d31b9d50ddb3dd0))

### Other
- name the 0.13.0 section in the upgrade guide ([#203](https://github.com/xtr-dev/payload-mailing/issues/203)) ([51ca43f](https://github.com/xtr-dev/payload-mailing/commit/51ca43f783666241744358d04bde0fb296dc8cdb))
- say per template engine how a value is inserted as markup ([#202](https://github.com/xtr-dev/payload-mailing/issues/202)) ([88e04b0](https://github.com/xtr-dev/payload-mailing/commit/88e04b0b0f92212ae8ad16d0b99466aeb12cc72c))
- add knip and remove unused files, exports and dev dependencies ([#199](https://github.com/xtr-dev/payload-mailing/issues/199)) ([548fbdd](https://github.com/xtr-dev/payload-mailing/commit/548fbdd399b189f6ec436de7dde90c50a43a6c88))

## [0.12.0](https://github.com/xtr-dev/payload-mailing/compare/v0.11.0...v0.12.0) - 2026-12-12

### Features
- preview of a stored email in the admin panel ([#197](https://github.com/xtr-dev/payload-mailing/issues/197)) ([2701f4e](https://github.com/xtr-dev/payload-mailing/commit/2701f4e713c782ef4aefe1cf88e794fb751a1e1b))

### Other
- name the 0.12.0 section in the upgrade guide ([#198](https://github.com/xtr-dev/payload-mailing/issues/198)) ([71364cf](https://github.com/xtr-dev/payload-mailing/commit/71364cf87421d2e6169f98fbbb959c2264e069c5))
- fix README examples that do not typecheck and unclear references ([#196](https://github.com/xtr-dev/payload-mailing/issues/196)) ([8f628f9](https://github.com/xtr-dev/payload-mailing/commit/8f628f98f6cbaf58034c7b21de6afe6f14b5a9ef))

## [0.11.0](https://github.com/xtr-dev/payload-mailing/compare/v0.10.1...v0.11.0) - 2026-12-12

### Features
- send-time variables that are resolved per send attempt and never stored ([#193](https://github.com/xtr-dev/payload-mailing/issues/193)) ([c446d4b](https://github.com/xtr-dev/payload-mailing/commit/c446d4b993f9e6d5e5ee97b5766b6b650cc1fffd))

### Fixes
- record a failed attempt although a host hook throws on the attempt count ([#194](https://github.com/xtr-dev/payload-mailing/issues/194)) ([2f76f46](https://github.com/xtr-dev/payload-mailing/commit/2f76f4655145a962ac2d53e4cb05867da2f4d2ed))

### Other
- name the 0.11.0 section in UPGRADING ([#195](https://github.com/xtr-dev/payload-mailing/issues/195)) ([b2e3ece](https://github.com/xtr-dev/payload-mailing/commit/b2e3ece04cfdd459066eb6a09330b97739f0d1bc))
- say when status hooks on the emails collection run twice ([#192](https://github.com/xtr-dev/payload-mailing/issues/192)) ([f9946f3](https://github.com/xtr-dev/payload-mailing/commit/f9946f3122aba38c513d5e28a6b05ddd27c11dbc))
- add UPGRADING.md with upgrade notes for 0.5.0 to 0.10.1 ([#191](https://github.com/xtr-dev/payload-mailing/issues/191)) ([58e9a83](https://github.com/xtr-dev/payload-mailing/commit/58e9a837e8e8b3524e4b0d20e9209b1b305e5af5))
- link the docs badge to plugins.xtr.dev ([#190](https://github.com/xtr-dev/payload-mailing/issues/190)) ([91bfb3c](https://github.com/xtr-dev/payload-mailing/commit/91bfb3c33b2d02f451ff1877ce0065caaa5f88af))

## [0.10.1](https://github.com/xtr-dev/payload-mailing/compare/v0.10.0...v0.10.1) - 2026-12-11

### Fixes
- refuse drafts on the emails collection at startup, with @xtr-dev/payload-tx ^0.2.0 ([#185](https://github.com/xtr-dev/payload-mailing/issues/185)) ([1c72d0f](https://github.com/xtr-dev/payload-mailing/commit/1c72d0fc8add72fbf06b0d84671378db3c47b2a2))

### Other
- name the package author xtr.dev ([#189](https://github.com/xtr-dev/payload-mailing/issues/189)) ([01d1381](https://github.com/xtr-dev/payload-mailing/commit/01d1381c8d843e00b0753b2f7cd3f429cc4d19cb))
- add the MIT LICENSE file, copyright xtr.dev ([#188](https://github.com/xtr-dev/payload-mailing/issues/188)) ([9a5a7d4](https://github.com/xtr-dev/payload-mailing/commit/9a5a7d4ad4391c3dbbb5300023c4e3283bc125a1))
- title the README "Payload Mailing" ([#187](https://github.com/xtr-dev/payload-mailing/issues/187)) ([d3d2a3a](https://github.com/xtr-dev/payload-mailing/commit/d3d2a3aca52213428b3a07ce42665ae901230245))
- README logo, badges and screenshots ([#186](https://github.com/xtr-dev/payload-mailing/issues/186)) ([03ef5f2](https://github.com/xtr-dev/payload-mailing/commit/03ef5f223676143d41e7c48e70792bfb78c1a8e8))

## [0.10.0](https://github.com/xtr-dev/payload-mailing/compare/v0.9.0...v0.10.0) - 2026-12-11

### Features
- let sendEmail join the caller's transaction with a req option ([#181](https://github.com/xtr-dev/payload-mailing/issues/181)) ([c6ac512](https://github.com/xtr-dev/payload-mailing/commit/c6ac5128e44acdbe285c800ef5cf6ec496c7c8ba))

### Fixes
- never resend a delivered email, run hooks for stuck failures, refuse script link schemes, requeue pending emails without a job ([#184](https://github.com/xtr-dev/payload-mailing/issues/184)) ([0d5455b](https://github.com/xtr-dev/payload-mailing/commit/0d5455b5201b61415b2f5cc21713ffb47a855379))
- adapter default sender, retryAttempts 0, single-line subjects, slug in collection overrides ([#182](https://github.com/xtr-dev/payload-mailing/issues/182)) ([e65c1fa](https://github.com/xtr-dev/payload-mailing/commit/e65c1fae82ff37a8453d1eeb0a8203962ffc118a))
- send an email at most once when processing overlaps ([#179](https://github.com/xtr-dev/payload-mailing/issues/179)) ([993acd3](https://github.com/xtr-dev/payload-mailing/commit/993acd355caa21b06114bdda85c59adee59766f4))

### Other
- README third pass from the line-by-line review ([#183](https://github.com/xtr-dev/payload-mailing/issues/183)) ([33b4af0](https://github.com/xtr-dev/payload-mailing/commit/33b4af0a6a79c9cad71a74ccd75db9a9182a3a57))
- shorten the README and add a production setup ([#180](https://github.com/xtr-dev/payload-mailing/issues/180)) ([fd0e67f](https://github.com/xtr-dev/payload-mailing/commit/fd0e67f80e760d789cabfb3398b9cc2df1670d16))
- **readme:** rewrite around a working quick start ([#178](https://github.com/xtr-dev/payload-mailing/issues/178)) ([fd99952](https://github.com/xtr-dev/payload-mailing/commit/fd99952053e8897f89e946271eed740c2b28dc40))
- **deps:** remove the unused @payloadcms/db-postgres devDependency ([#177](https://github.com/xtr-dev/payload-mailing/issues/177)) ([bd7b37c](https://github.com/xtr-dev/payload-mailing/commit/bd7b37cf5f91d81aff6f28c71578365e06739f73))

## [0.9.0](https://github.com/xtr-dev/payload-mailing/compare/v0.8.0...v0.9.0) - 2026-11-27

### Breaking
- **templates:** require liquidjs ^10.30.1 so {% echo %} output is HTML-escaped ([#174](https://github.com/xtr-dev/payload-mailing/issues/174)) ([253f847](https://github.com/xtr-dev/payload-mailing/commit/253f8478eb2d0760f494740252019fe0c1875874))
- **retry:** stop processAllEmails retrying emails that used up their attempts ([#173](https://github.com/xtr-dev/payload-mailing/issues/173)) ([ff8b0a6](https://github.com/xtr-dev/payload-mailing/commit/ff8b0a66853c7cc834073070dcbc7bd60ee806da))
- **send:** throw ImmediateProcessingError when an immediate send is not delivered ([#172](https://github.com/xtr-dev/payload-mailing/issues/172)) ([318618b](https://github.com/xtr-dev/payload-mailing/commit/318618bedddc29af2476e4c450c0047d7fa09eb4))

### Other
- **readme:** use the shared v0.x pre-release note ([#176](https://github.com/xtr-dev/payload-mailing/issues/176)) ([d4624a5](https://github.com/xtr-dev/payload-mailing/commit/d4624a58816b1706a7fe2e69024ab5b2072cf9bb))
- **dev:** make the dev app build and drop the unused mongodb adapter ([#175](https://github.com/xtr-dev/payload-mailing/issues/175)) ([24d6ffc](https://github.com/xtr-dev/payload-mailing/commit/24d6ffc4b9331325f161f44a01c64329213691da))

## [0.8.0](https://github.com/xtr-dev/payload-mailing/compare/v0.7.1...v0.8.0) - 2026-11-27

### Features
- **send:** throw ImmediateProcessingError when an email was queued but the inline run failed ([#163](https://github.com/xtr-dev/payload-mailing/issues/163)) ([500169d](https://github.com/xtr-dev/payload-mailing/commit/500169d2d0e71c09c00403a5e9f55ac42a194e3f))

### Fixes
- **jobs:** ignore finished jobs when checking for an email's existing job ([#170](https://github.com/xtr-dev/payload-mailing/issues/170)) ([553bbf1](https://github.com/xtr-dev/payload-mailing/commit/553bbf1286fb6c138ad6b8d1af8cc5b0fdee94b4))
- **retry:** release emails left in processing by a crashed send ([#169](https://github.com/xtr-dev/payload-mailing/issues/169)) ([8d5e430](https://github.com/xtr-dev/payload-mailing/commit/8d5e430ed618c2d6a4306ab579f4a5689629ec41))
- **retry:** make retryFailedEmails find emails that used up their attempts ([#167](https://github.com/xtr-dev/payload-mailing/issues/167)) ([20bafc5](https://github.com/xtr-dev/payload-mailing/commit/20bafc5da7e15d538d0e5445d217614ee6660383))
- **retry:** retry failed sends automatically after retryDelay ([#166](https://github.com/xtr-dev/payload-mailing/issues/166)) ([50306af](https://github.com/xtr-dev/payload-mailing/commit/50306af077e7cd9013e2c669c9394c8c4588d5b6))
- **dev:** use the default initOrder in the demo config ([#125](https://github.com/xtr-dev/payload-mailing/issues/125)) ([d4e5312](https://github.com/xtr-dev/payload-mailing/commit/d4e5312759104dd1cf08eea947533a17507d979b))
- **logger:** cache the plugin logger per payload instance ([#124](https://github.com/xtr-dev/payload-mailing/issues/124)) ([709adbb](https://github.com/xtr-dev/payload-mailing/commit/709adbb9905f23e64da19415ba16f95b829f93c8))
- **dev:** name Liquid, not Handlebars, in the playground seed and types ([#118](https://github.com/xtr-dev/payload-mailing/issues/118)) ([ef0065e](https://github.com/xtr-dev/payload-mailing/commit/ef0065e12def883306f883068016ff397a9bdf60))
- **deps:** remove unused react-dom peer ([#113](https://github.com/xtr-dev/payload-mailing/issues/113)) ([039c008](https://github.com/xtr-dev/payload-mailing/commit/039c00833cd50902b16543c4f16d4a0c4a3d0658))
- **templates:** render mustache subject and text verbatim ([#110](https://github.com/xtr-dev/payload-mailing/issues/110)) ([9fdc0e6](https://github.com/xtr-dev/payload-mailing/commit/9fdc0e642ac6e2ffe48bac603dd5e95e3adeac87))
- **types:** accept string recipients in sendEmail's data option ([#108](https://github.com/xtr-dev/payload-mailing/issues/108)) ([256e845](https://github.com/xtr-dev/payload-mailing/commit/256e845a34340ca806610a38ba34eb529567cfbc))
- **recipients:** reject a to value that normalizes to no addresses ([#106](https://github.com/xtr-dev/payload-mailing/issues/106)) ([5ae0808](https://github.com/xtr-dev/payload-mailing/commit/5ae08088507d16e6086b5d0962f9a56ab14c64af))

### Other
- **deps:** remove the unused mongodb-memory-server devDependency ([#171](https://github.com/xtr-dev/payload-mailing/issues/171)) ([157892c](https://github.com/xtr-dev/payload-mailing/commit/157892c5dc2c612529d2177f53bc5803716c5cb6))
- **dev:** remove the broken dev:memory and dev:start scripts ([#168](https://github.com/xtr-dev/payload-mailing/issues/168)) ([9ef5280](https://github.com/xtr-dev/payload-mailing/commit/9ef52803ed17f760cf801aa5603c2a1d24ad8dfe))
- audit README and docs for accuracy and brevity ([#165](https://github.com/xtr-dev/payload-mailing/issues/165)) ([264fea7](https://github.com/xtr-dev/payload-mailing/commit/264fea7a8ef2369fbf401025daf9929516d8256d))
- bump dev dependencies to clear security advisories ([#164](https://github.com/xtr-dev/payload-mailing/issues/164)) ([8f81c1b](https://github.com/xtr-dev/payload-mailing/commit/8f81c1b33545a1752582afca74b9c3c5c9663034))
- **templates:** cover renderTemplate refusing an unknown slug ([#136](https://github.com/xtr-dev/payload-mailing/issues/136)) ([55f1059](https://github.com/xtr-dev/payload-mailing/commit/55f1059a893249641813e8532be7d36d93f49ece))
- **mailing:** pin defaultFrom resolution at the send boundary ([#135](https://github.com/xtr-dev/payload-mailing/issues/135)) ([55253a9](https://github.com/xtr-dev/payload-mailing/commit/55253a9a05716d24836a86c7024a5318f0ad7d6c))
- **email-processor:** cover the processor guards and dispatch order ([#162](https://github.com/xtr-dev/payload-mailing/issues/162)) ([5724383](https://github.com/xtr-dev/payload-mailing/commit/57243833b94451cb298b18235fe08f871c5e051a))
- **typecheck:** add a typecheck script and run it in CI ([#129](https://github.com/xtr-dev/payload-mailing/issues/129)) ([a309a97](https://github.com/xtr-dev/payload-mailing/commit/a309a97376859e7ee99f495d1443da08726d2620))
- **e2e:** add a playwright config that scopes test:e2e to the e2e spec ([#128](https://github.com/xtr-dev/payload-mailing/issues/128)) ([ea19022](https://github.com/xtr-dev/payload-mailing/commit/ea1902239a64e563d5987da1f6473cc7b9cf7b0d))
- **readme:** document the initOrder and richTextEditor options ([#127](https://github.com/xtr-dev/payload-mailing/issues/127)) ([5591f53](https://github.com/xtr-dev/payload-mailing/commit/5591f539c223b5e601f43a64f08bb02a26049ec4))
- **pnpm:** stop install from adopting an ancestor's workspace ([#126](https://github.com/xtr-dev/payload-mailing/issues/126)) ([c0ec5bd](https://github.com/xtr-dev/payload-mailing/commit/c0ec5bd34ddce783029190c0865b0f1a708a74f8))
- **plugin:** pin the adminPreview:false field and endpoint asymmetry ([#123](https://github.com/xtr-dev/payload-mailing/issues/123)) ([cb0c572](https://github.com/xtr-dev/payload-mailing/commit/cb0c5722ad6e3815c89615cfc35e429a6595a736))
- **plugin:** cover host collections that collide with plugin slugs ([#122](https://github.com/xtr-dev/payload-mailing/issues/122)) ([5bfcecd](https://github.com/xtr-dev/payload-mailing/commit/5bfcecde34381918d4de04e12443491b806651fd))
- **plugin:** cover onInit ordering for initOrder before and after ([#121](https://github.com/xtr-dev/payload-mailing/issues/121)) ([8db64e3](https://github.com/xtr-dev/payload-mailing/commit/8db64e3a3787a0ea6301c3e9ec087bd5563040ce))
- **plugin:** cover custom template slugs on the email relationship ([#120](https://github.com/xtr-dev/payload-mailing/issues/120)) ([68bf070](https://github.com/xtr-dev/payload-mailing/commit/68bf0705e69ae6db96b9a766fb41618953741c10))
- **exports:** pin default export aliases to their named references ([#119](https://github.com/xtr-dev/payload-mailing/issues/119)) ([51b54bd](https://github.com/xtr-dev/payload-mailing/commit/51b54bde490d8e2c517154d38a53d6169e62824c))
- name the real template engines in DEVELOPMENT.md ([#117](https://github.com/xtr-dev/payload-mailing/issues/117)) ([bf1128b](https://github.com/xtr-dev/payload-mailing/commit/bf1128b1a0adb9b1e7223c535c4021c09f7e9dfe))
- **send:** cover sendEmail's create contract and recipient input types ([#116](https://github.com/xtr-dev/payload-mailing/issues/116)) ([0a378a9](https://github.com/xtr-dev/payload-mailing/commit/0a378a9f87a43be27b445fcb7b5dc9d9342afc6c))
- **send:** cover sendEmail's immediate processing path ([#115](https://github.com/xtr-dev/payload-mailing/issues/115)) ([0c6be65](https://github.com/xtr-dev/payload-mailing/commit/0c6be656f033104989531c820c79af6f72af5185))
- **helpers:** cover display-name header-injection guards ([#114](https://github.com/xtr-dev/payload-mailing/issues/114)) ([cd8a428](https://github.com/xtr-dev/payload-mailing/commit/cd8a4280e8067c87ee714a174f7c02e3ee512234))
- **recipients:** cover address parsing and header-injection guards ([#111](https://github.com/xtr-dev/payload-mailing/issues/111)) ([4ff527f](https://github.com/xtr-dev/payload-mailing/commit/4ff527fb22e9722e8e57572e9cb8347617266deb))
- **helpers:** cover parseAndValidateEmails normalization and validation ([#109](https://github.com/xtr-dev/payload-mailing/issues/109)) ([1eef0e7](https://github.com/xtr-dev/payload-mailing/commit/1eef0e79b0601452e84149f576f5ef0e2430cf35))
- **mailing:** cover processEmailItem's claim, retry and send contract ([#107](https://github.com/xtr-dev/payload-mailing/issues/107)) ([7f78c43](https://github.com/xtr-dev/payload-mailing/commit/7f78c43c94b1ec05e4aadb98c3369bf2e0997c63))

## [0.7.1](https://github.com/xtr-dev/payload-mailing/compare/v0.7.0...v0.7.1) - 2026-11-26

### Fixes
- fill templateSlug for numeric template IDs ([#159](https://github.com/xtr-dev/payload-mailing/issues/159)) ([da06ab0](https://github.com/xtr-dev/payload-mailing/commit/da06ab0904f05c801042f11d798237684cd2b557))
- resolve dotted names in required template variables ([#161](https://github.com/xtr-dev/payload-mailing/issues/161)) ([cb45d65](https://github.com/xtr-dev/payload-mailing/commit/cb45d65f0dc9ca81a947968535af018d18204db1))
- render template variables in rich-text link URLs ([#160](https://github.com/xtr-dev/payload-mailing/issues/160)) ([9e0cbbd](https://github.com/xtr-dev/payload-mailing/commit/9e0cbbd210fb33b5270f5e8be3f35253b9fbedc4))
- run processImmediately jobs on non-default queues ([#158](https://github.com/xtr-dev/payload-mailing/issues/158)) ([eae040b](https://github.com/xtr-dev/payload-mailing/commit/eae040bb43ed152daaf0667ff0edebbcb0e77a47))

## [0.7.0] - 2026-11-25

### Features
- **templates:** perPart() gives a variable separate HTML and text values ([#149](https://github.com/xtr-dev/payload-mailing/issues/149)) ([75bf293](https://github.com/xtr-dev/payload-mailing/commit/75bf293eb95c33eea312d535ce1284e6d48da5d1))
- **filters:** locale, currency and timeZone options for formatDate/formatCurrency ([#150](https://github.com/xtr-dev/payload-mailing/issues/150)) ([5e7aab0](https://github.com/xtr-dev/payload-mailing/commit/5e7aab005024e3b4e2135ee06772510d197a431c))
- **templates:** add strictTemplates to fail on template errors instead of falling back ([#148](https://github.com/xtr-dev/payload-mailing/issues/148)) ([8572e85](https://github.com/xtr-dev/payload-mailing/commit/8572e858efbe5a2c18a79d43eea52e74e7347931))
- **filters:** locale, currency and timeZone options for formatDate/formatCurrency ([43d6dc5](https://github.com/xtr-dev/payload-mailing/commit/43d6dc506d2427a85b386651e0c8bfd96f62a658))
- **templates:** perPart() gives a variable separate HTML and text values ([a4ae44c](https://github.com/xtr-dev/payload-mailing/commit/a4ae44c733df91e27df8c2bf90b7b2577b541fde))
- **templates:** add strictTemplates to fail on template errors instead of falling back ([1215c00](https://github.com/xtr-dev/payload-mailing/commit/1215c00e1b5d21ab9eb0f2fea95b8512c537659b))

### Fixes
- **richtext:** read Payload 3 link fields, render autolinks, resolve internal links ([#147](https://github.com/xtr-dev/payload-mailing/issues/147)) ([5b71a2d](https://github.com/xtr-dev/payload-mailing/commit/5b71a2d139fea87a7cc2f8a010f7ad8e9c5bf6ac))
- **richtext:** keep Liquid tags verbatim when escaping text nodes ([#155](https://github.com/xtr-dev/payload-mailing/issues/155)) ([4b7fac7](https://github.com/xtr-dev/payload-mailing/commit/4b7fac79d662a3b7dfa6db06f10da5ebc0fcab7d))
- **preview:** check template access in the preview endpoint; export escapeHtml ([#153](https://github.com/xtr-dev/payload-mailing/issues/153)) ([5210651](https://github.com/xtr-dev/payload-mailing/commit/5210651fa38e8496b0a4745574a3d1ada1340305))
- **richtext:** engine-aware tag passthrough, escaped fallback on parse errors ([2beca2f](https://github.com/xtr-dev/payload-mailing/commit/2beca2ffe8411a96487f6b45ed487352b5182304))
- **richtext:** keep Liquid tags verbatim when escaping text nodes ([3a53bd8](https://github.com/xtr-dev/payload-mailing/commit/3a53bd8e32942a39d5482b9456e1e4efeb7ccc54))
- **richtext:** don't escape quotes in text nodes so quoted Liquid args parse ([df1cb3a](https://github.com/xtr-dev/payload-mailing/commit/df1cb3a1173c442347d200af49a5723073c6aa7c))
- **preview:** static export test, escape single quotes, handle throwing access ([c2dfc7b](https://github.com/xtr-dev/payload-mailing/commit/c2dfc7bf9736b2fc3ab93e067542936252f36ccb))
- **templates:** guard perPart resolution against cyclic variables ([6ec71a0](https://github.com/xtr-dev/payload-mailing/commit/6ec71a04aca02835aa2f28b23e8dc06e3edcc101))
- **templates:** strict mode also rejects unknown filters and missing engines ([c1d8588](https://github.com/xtr-dev/payload-mailing/commit/c1d858805186f9f216a52cf0b0cfaa1023dbc9b4))
- **filters:** validate locale/currency/timeZone at init, fall back on bad filter args ([415b7f5](https://github.com/xtr-dev/payload-mailing/commit/415b7f571df4d1f896480679a319e2588e8db221))
- **preview:** check template access in the preview endpoint; export escapeHtml ([2662cce](https://github.com/xtr-dev/payload-mailing/commit/2662cce7bf1ca20c554ea7693a83404c6ef04faa))
- **richtext:** read Payload 3 link fields, render autolinks, resolve internal links ([3923be9](https://github.com/xtr-dev/payload-mailing/commit/3923be9a92f8f669f91b1c3424ebe10f6aedbcda))
- **queue:** sort equal-priority emails oldest-first via Local API array ([b1f14e1](https://github.com/xtr-dev/payload-mailing/commit/b1f14e10e6b98c19eafb4bce413c0d8612996544))
- **scripts:** resolve package.json path instead of assuming it's relative ([13bccf0](https://github.com/xtr-dev/payload-mailing/commit/13bccf09348e41ef2191283063c61a5b0cbb0573))
- **docs:** tie README's PayloadCMS floor to package.json's peerDependency ([1b28a37](https://github.com/xtr-dev/payload-mailing/commit/1b28a3750acd90658ce79858d4cd1960bdb5cce9))
- **dev:** call seedUser in onInit so a dev user actually exists ([f9b3f4d](https://github.com/xtr-dev/payload-mailing/commit/f9b3f4d032882f3b4934da14f7e2b7cda3d43f41))
- **sendEmail:** honor per-send queue override ([e119bf0](https://github.com/xtr-dev/payload-mailing/commit/e119bf0949114a6bdab9482efc8c1210aad7ced9))
- **deps:** remove unused payload-automation peer ([162415a](https://github.com/xtr-dev/payload-mailing/commit/162415ad7de9545544ef222b6eced1912b4fb9c0))
- **queue:** process equal-priority emails FIFO ([b068358](https://github.com/xtr-dev/payload-mailing/commit/b068358c4584f73f3653cb79ad45894c975fa2de))
- **deps:** declare @payloadcms/richtext-lexical as a required peer dependency ([8150076](https://github.com/xtr-dev/payload-mailing/commit/8150076d250953e6f17d8d32adb81c8d694502ef))

### Other
- release through the shared workflow with xtr-dev/changelog ([#157](https://github.com/xtr-dev/payload-mailing/issues/157)) ([02efbc8](https://github.com/xtr-dev/payload-mailing/commit/02efbc825235110a8529dd8bd39cb0f2df9a6b42))
- document the per-send queue option ([#112](https://github.com/xtr-dev/payload-mailing/issues/112)) ([2ee4506](https://github.com/xtr-dev/payload-mailing/commit/2ee4506f2080cd220fb33b668deda79ca2e4a864))
- staff-only access in the README examples ([#156](https://github.com/xtr-dev/payload-mailing/issues/156)) ([93e2c9e](https://github.com/xtr-dev/payload-mailing/commit/93e2c9e628dd4262e7a675c3633da8758c1f17a2))
- staff-only access in the README examples ([98f2102](https://github.com/xtr-dev/payload-mailing/commit/98f21028c76d6ac17884deb8abb94b01e9a17980))
- **richtext:** an internal-link resolver returning javascript: still yields href="#" ([a34d6f7](https://github.com/xtr-dev/payload-mailing/commit/a34d6f7b719b11c3b6ee6ed423a250037c879082))
- gate CI and publish on test:int now that it actually runs ([79de840](https://github.com/xtr-dev/payload-mailing/commit/79de840ff4edf0c3d0d176ecd13caa286526a77e))
- **changelog:** note new richtext-lexical peerDependency under Unreleased ([0dafda5](https://github.com/xtr-dev/payload-mailing/commit/0dafda57223a91647292312a61d2ec436e17daf3))
- **int:** give test:int its own vitest config so dev/int.spec.ts actually runs ([9288440](https://github.com/xtr-dev/payload-mailing/commit/9288440dcae9823413180be2dba1b032c4861196))
