const { existsSync } = require('node:fs');
const { resolve } = require('node:path');
const { withEntitlementsPlist } = require('expo/config-plugins');

const PUSH_ONLY_PERMISSIONS = ['android.permission.POST_NOTIFICATIONS', 'android.permission.RECEIVE_BOOT_COMPLETED'];

/**
 * `app.json` and what push needs, only where it is set up (docs/guides/mobile.md, Push notifications): Android with
 * Firebase's `google-services.json`, iOS with `extra.iosPush` set to true. Without them the build asks for no
 * permission or entitlement it did not ask for before.
 */
module.exports = ({ config }) => {
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON || './google-services.json';
  const android = existsSync(resolve(__dirname, googleServicesFile));
  const ios = config.extra?.iosPush === true;
  const blocked = config.android?.blockedPermissions ?? [];
  const next = {
    ...config,
    android: {
      ...config.android,
      ...(android && { googleServicesFile }),
      blockedPermissions: android ? blocked : [...blocked, ...PUSH_ONLY_PERMISSIONS],
    },
    extra: { ...config.extra, push: { ios, android } },
  };
  if (ios) return next;
  // Prebuild applies the plugin of `expo-notifications` by itself, and a free Apple team can't sign its entitlement.
  return withEntitlementsPlist(next, (mod) => {
    delete mod.modResults['aps-environment'];
    return mod;
  });
};
