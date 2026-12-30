'use strict'

const NATIVE_HOST = 'com.matthewfallshaw.chrometabsfinder'

// Private
function assert (condition, message) {
  if (!condition) {
    message = message || 'Assertion failed'
    throw new Error(message)
  }
}

function reply (reply, port, profile) {
  const replyText = JSON.stringify({ reply: reply, profile: profile })
  console.log(replyText)
  port.postMessage(replyText)
}

function focusTab (tab, port, profile) {
  chrome.tabs.get(tab.id, (tabInfo) => {
    chrome.windows.update(tabInfo.windowId, { focused: true }, () => {
      chrome.tabs.update(tab.id, { active: true, highlighted: true })
    })
  })
  reply('Focused tab', port, profile)
};

function focusWindowContainingTab (tab, port, profile) {
  chrome.tabs.get(tab.id, (tabInfo) => {
    chrome.windows.update(tabInfo.windowId, { focused: true })
  })
  reply('Focused window', port, profile)
};

async function getProfile () {
  const { profile } = await chrome.storage.sync.get('profile')
  return profile || 'default'
}

function findTab (search, callback, port) {
  assert(search.title || search.url || search.not_title || search.not_url,
    'in findAndFocusTab, when passing a table of search parameters, I need one of `title` or `url`')

  // Check for unexpected search properties
  const allowed = [
    'title', 'url', 'not_title', 'not_url', 'profile', 'windowType',
  ]
  Object.keys(search).forEach((key) => {
    if (!allowed.includes(key)) {
      console.log('warning: search includes unexpected key ' + key)
    }
  })

  // chrome.tabs.query query object from search object
  const query = { windowType: search.windowType || 'normal' }
  for (const key of ['title', 'url']) {
    if (search[key]) query[key] = search[key]
  }

  function findTabs (search, callback, port, profile) {
    try {
      chrome.tabs.query(query, (tabs) => {
        const found = tabs.some((tab) => {
          if ((!search.not_title ||
               !tab.title.match(new RegExp(search.not_title))) &&
               (!search.not_url ||
               !tab.url.match(new RegExp(search.not_url)))) {
            callback(tab, port, profile)
            return true
          } else {
            return false
          }
        })
        if (!found) {
          reply('findTab: Nothing found.', port, profile)
        }
      })
    } catch (err) {
      console.log(err)
      reply('findTab: Unhandled error.', port, profile)
    }
  }

  // First check profile…
  getProfile().then((profile) => {
    if (search.profile && (search.profile !== profile)) {
      // … if profile doesn't match, fail
      reply('findTab: Wrong profile - wanted:' + search.profile + '.', port, profile)
      return false
    } else {
      // … if profile does match, search tabs
      return findTabs(search, callback, port, profile)
    }
  })
};

// Public
function findAndFocusTab (search, port) {
  findTab(search, focusTab, port)
}

function findAndFocusWindowContainingTab (search, port) {
  findTab(search, focusWindowContainingTab, port)
}

async function focusProfile (wanted, port) {
  if (typeof wanted !== 'string' || !wanted.trim()) {
    return reply('focusProfile: Expected a profile name.', port)
  }

  let profile
  try {
    profile = await getProfile()
    if (profile !== wanted) {
      return reply('focusProfile: Wrong profile - wanted:' + wanted + '.',
        port, profile)
    }

    const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] })
    if (!win || !Number.isInteger(win.id) || win.id < 0) {
      return reply('focusProfile: No normal window found.', port, profile)
    }
    await chrome.windows.update(win.id, { focused: true })
  } catch (err) {
    return reply('focusProfile: ' + err.message, port, profile)
  }
  reply('Focused window', port, profile)
}

function getAllTabs (port) {
  chrome.windows.getAll({ populate: true }, (windows) => {
    const allTabs = windows.reduce((all, one) => {
      return all.concat(one.tabs)
    }, [])
    reply({ windows: allTabs }, port)
  })
}

// Defaults
chrome.runtime.onInstalled.addListener(async () => {
  const items = await chrome.storage.sync.get('profile')
  if (typeof items.profile === 'undefined') {
    await chrome.storage.sync.set({ profile: 'default' })
  }
})

function help (port) {
  reply(JSON.stringify([
    { 'focus': { 'title': '?', 'url': '?' } },
    { 'focusWindowContaining': { 'title': '?', 'url': '?' } },
    { 'focusProfile': '?' },
    'getAllTabs',
    'help',
  ]), port, '??')
}

// Global port reference for service worker
let nativePort = null

// Listeners
function connect () {
  if (nativePort) {
    nativePort.disconnect()
  }

  nativePort = chrome.runtime.connectNative(NATIVE_HOST)

  nativePort.onMessage.addListener((msg) => {
    try {
      const command = msg['msg']
      if (command['focus']) {
        console.log('Focusing a tab')
        findAndFocusTab(command['focus'], nativePort)
      } else if (command['focusWindowContaining']) {
        console.log('Focusing a window')
        findAndFocusWindowContainingTab(command['focusWindowContaining'], nativePort)
      } else if (Object.hasOwn(command, 'focusProfile')) {
        focusProfile(command.focusProfile, nativePort)
      } else if (command === 'getAllTabs') {
        console.log('getAllTabs')
        getAllTabs(nativePort)
      } else if (command === 'help') {
        console.log('help')
        help(nativePort)
      } else {
        reply('Unrecognised command: ' + JSON.stringify(command), nativePort)
      }
    } catch (err) {
      console.log(err)
      try {
        reply('Received poorly formed: ' + JSON.stringify(msg), nativePort)
      } catch (err) {
        console.log(err)
        reply('Received very poorly formed: ' + msg, nativePort)
      }
    }
  })

  nativePort.onDisconnect.addListener(() => {
    console.log('Native host disconnected')
    nativePort = null
    // Don't auto-reconnect immediately to avoid loops
    // Connection will be re-established when service worker receives next
    // message
  })

  return nativePort
}

// Ensure connection on startup and when service worker wakes up
chrome.runtime.onStartup.addListener(() => {
  connect()
})

// Connect immediately if not already connected
if (!nativePort) {
  connect()
}

/* eslint-env webextensions */
