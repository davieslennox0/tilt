import React, { Children, ReactNode } from 'react'
import { Text as RNText, TextProps } from 'react-native'
import { font } from '@/constants/theme'
import { splitNumbers } from './split-numbers'

/** Follows the phone's font size up to here; past it, numbers would no longer fit their cards. */
const MAX_SCALE = 1.2
const mono = { fontFamily: font.mono }

/** The app's only text component: Inter, with every number, price and % in JetBrains Mono. */
export function Text({ style, children, ...props }: TextProps) {
  // "{n}% of" arrives as several strings; join them so a number isn't cut off from its sign
  const parts: ReactNode[] = []
  Children.toArray(children).forEach((c) => {
    const last = parts.length - 1
    if (typeof c !== 'string' && typeof c !== 'number') parts.push(c)
    else if (typeof parts[last] === 'string') parts[last] += String(c)
    else parts.push(String(c))
  })
  return (
    <RNText maxFontSizeMultiplier={MAX_SCALE} {...props} style={[{ fontFamily: font.ui }, style]}>
      {parts.map((p, i) =>
        typeof p !== 'string' ? (
          <React.Fragment key={i}>{p}</React.Fragment>
        ) : (
          splitNumbers(p).map((x, k) =>
            x.number ? (
              <RNText key={`${i}-${k}`} style={mono}>
                {x.text}
              </RNText>
            ) : (
              x.text
            ),
          )
        ),
      )}
    </RNText>
  )
}
