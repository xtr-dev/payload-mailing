// How the host of the upgrade test adds the plugin to its Payload config. Both the old
// version and the build load this file, so it uses only what both export.
import { mailingPlugin } from '@xtr-dev/payload-mailing'

/** An email adapter that accepts every message and sends nothing. */
const silentEmailAdapter = () => ({
  name: 'upgrade-test',
  defaultFromAddress: 'noreply@example.com',
  defaultFromName: 'Upgrade test',
  sendEmail: async () => {},
})

export default () => ({
  email: silentEmailAdapter,
  plugins: [
    mailingPlugin({
      defaultFrom: 'noreply@example.com',
      defaultFromName: 'Upgrade test',
      // A layout, so that templates with and without one are stored.
      layouts: {
        branded: { html: '<div class="branded"><header>Example</header>{{ content }}<footer>Bye</footer></div>' },
      },
      queue: 'default',
      retryAttempts: 3,
    }),
  ],
})
