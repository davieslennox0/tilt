const { withAndroidStyles, AndroidConfig } = require('expo/config-plugins')

// Tilt is always dark, but a phone in light mode draws a white bar behind the three navigation buttons.
// Let the app show through and keep the buttons light.
module.exports = (config) =>
  withAndroidStyles(config, (c) => {
    const parent = AndroidConfig.Styles.getAppThemeGroup()
    for (const [name, value] of [
      ['android:windowLightNavigationBar', 'false'],
      ['android:enforceNavigationBarContrast', 'false'],
    ]) {
      c.modResults = AndroidConfig.Styles.assignStylesValue(c.modResults, {
        add: true,
        parent,
        name,
        value,
        targetApi: name.includes('enforce') ? '29' : '27',
      })
    }
    return c
  })
