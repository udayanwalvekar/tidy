import type { ClientModule } from 'claude-code'

// Draws nothing: laid over what stands above the prompt, it tells the hooks module how many rows
// that takes, so the ✦ can stay on the prompt's line under it (register.tsx, `above`).
const Tall: ClientModule<{ loaded: number }, string> = (props, surface) => {
  const { Box } = surface.elements
  const now = `${props.loaded} ${surface.rows}`
  if (surface.rows > 0 && now !== surface.state) {
    surface.setState(now)
    surface.post({ rows: surface.rows })
  }
  return <Box />
}

export default Tall
