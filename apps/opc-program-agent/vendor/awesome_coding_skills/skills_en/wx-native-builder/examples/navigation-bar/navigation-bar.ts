/**
 * Custom navigation bar component.
 *
 * Renders a WeUI-style navigation bar that aligns with the WeChat capsule
 * button. Required because the app runs with `"navigationStyle": "custom"`, so
 * every page must draw its own top bar. Data is received via `properties`; the
 * component never fetches data and communicates upward via `triggerEvent`.
 *
 * SDK note: uses `wx.getWindowInfo()` / `wx.getDeviceInfo()` (base library
 * >= 2.20.1). On older base libraries, replace both with the deprecated
 * `wx.getSystemInfo()` and read `windowWidth` / `safeArea` / `platform` from
 * its single result.
 */
Component({
  options: {
    multipleSlots: true, // Enable multiple named slots (left/center/right).
  },

  properties: {
    extClass: { type: String, value: '' },
    title: { type: String, value: '' },
    background: { type: String, value: '' },
    color: { type: String, value: '' },
    back: { type: Boolean, value: true },
    loading: { type: Boolean, value: false },
    homeButton: { type: Boolean, value: false },
    // Fade animation on show/hide when true.
    animated: { type: Boolean, value: true },
    // Toggle visibility; the bar keeps its height placeholder when hidden.
    show: { type: Boolean, value: true, observer: '_showChange' },
    // Navigation depth used when `back` is true.
    delta: { type: Number, value: 1 },
  },

  data: {
    displayStyle: '',
    ios: false,
    innerPaddingRight: '',
    leftWidth: '',
    safeAreaTop: '',
  },

  lifetimes: {
    attached() {
      const rect = wx.getMenuButtonBoundingClientRect()
      const windowInfo = wx.getWindowInfo()
      const deviceInfo = wx.getDeviceInfo()
      const isAndroid = deviceInfo.platform === 'android'
      const isDevtools = deviceInfo.platform === 'devtools'
      this.setData({
        ios: !isAndroid,
        innerPaddingRight: `padding-right: ${windowInfo.windowWidth - rect.left}px`,
        leftWidth: `width: ${windowInfo.windowWidth - rect.left}px`,
        safeAreaTop:
          isDevtools || isAndroid
            ? `height: calc(var(--height) + ${windowInfo.safeArea.top}px); padding-top: ${windowInfo.safeArea.top}px`
            : '',
      })
    },
  },

  methods: {
    _showChange(show: boolean) {
      const animated = this.data.animated
      let displayStyle = ''
      if (animated) {
        displayStyle = `opacity: ${show ? '1' : '0'};transition:opacity 0.5s;`
      } else {
        displayStyle = `display: ${show ? '' : 'none'}`
      }
      this.setData({ displayStyle })
    },

    back() {
      const { delta } = this.data
      if (delta) {
        wx.navigateBack({ delta })
      }
      this.triggerEvent('back', { delta }, {})
    },

    home() {
      this.triggerEvent('home', {}, {})
    },
  },
})
