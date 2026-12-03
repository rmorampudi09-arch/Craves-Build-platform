package com.cravesapp

import org.junit.Assert.assertEquals
import org.junit.Test

/** Back to Craves (round 9): where the bubble settles after the rider drags it. */
class RiderBubbleTest {
  // A 1080 × 2340 phone at density 3: the bubble is 168 px, 24 px in from the side.
  private val size = 168
  private val edge = 24
  private val width = 1080
  private val height = 2340

  @Test
  fun settlesAtTheNearerSide() {
    assertEquals(edge to 900, bubbleSpot(100, 900, size, edge, width, height))
    assertEquals(width - size - edge to 900, bubbleSpot(700, 900, size, edge, width, height))
    // Its middle just left of the screen's middle: the left side.
    assertEquals(edge to 900, bubbleSpot(width / 2 - size / 2 - 1, 900, size, edge, width, height))
  }

  @Test
  fun staysInsideTheScreenFromTopToBottom() {
    assertEquals(edge to edge, bubbleSpot(0, -300, size, edge, width, height))
    assertEquals(edge to height - size - edge, bubbleSpot(0, 5000, size, edge, width, height))
  }
}
