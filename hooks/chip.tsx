import type { ClientModule } from 'claude-code'

// The click target joined to the chat's name pill on the prompt's top rule: a ✦ in the pill's
// own colours (black on the chat's colour). Under the pointer it turns over (dark, the ✦ in the
// chat's colour) and says "open" (or "close"), so it reads as a button; a terminal can't change the mouse
// cursor itself. A left click that comes up on it tells the hooks module, which opens the panel.
// When messages wait, their count stands beside it in amber (the panel's "waits on you" colour), or
// the ✦ itself is amber where a number doesn't fit.
type Props = { text: string; hot: string; count: string; hotCount: string; lit: boolean; bg: string; badge: string }
type State = { hot: boolean }

const Chip: ClientModule<Props, State> = (props, surface) => {
  const { Text } = surface.elements
  surface.onPointer(e => {
    const hot = surface.state?.hot ?? false
    const off = e.y !== 0 || e.x < 0 || (surface.columns > 0 && e.x >= surface.columns)
    // Lit only by a pointer resting over it (no button held); a press, a leave or a move off it
    // puts it out, so it can't stay lit after a click or in a terminal that reports no hover.
    const over = e.type === 'enter' || (e.type === 'move' && !e.button && !off)
    const out = e.type === 'leave' || e.type === 'up' || e.type === 'down' || (e.type === 'move' && off)
    if (over && !hot) surface.setState({ hot: true })
    else if (out && hot) surface.setState({ hot: false })
    // A press that comes up off the mark (dragged away) opens nothing.
    if (e.type === 'up' && e.button === 'left' && !off) surface.post({ open: true })
  })
  const hot = surface.state?.hot ?? false
  const count = hot ? props.hotCount : props.count
  return (
    <Text>
      {hot ? (
        <Text bold color={props.bg} backgroundColor="#111111">
          {props.hot}
        </Text>
      ) : (
        <Text color={props.lit ? '#111111' : 'inverseText'} backgroundColor={props.lit ? props.badge : props.bg}>
          {props.text}
        </Text>
      )}
      {count ? (
        <Text bold color="#111111" backgroundColor={props.badge}>
          {count}
        </Text>
      ) : null}
    </Text>
  )
}

export default Chip
