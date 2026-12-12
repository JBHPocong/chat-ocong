package com.example.core.qr

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.ln

/**
 * Pure Kotlin QR Code Matrix Encoder (ISO/IEC 18004 Model 2, Byte Mode, ECC Level M, Versions 1..18)
 * Ported directly from website script.js encodeQrMatrix for QRIS DANA rendering without extra dependencies.
 */
object QrMatrixEncoder {
  private val gfExp = IntArray(512)
  private val gfLog = IntArray(256)

  init {
    var x = 1
    for (i in 0 until 255) {
      gfExp[i] = x
      gfLog[x] = i
      x = x shl 1
      if ((x and 0x100) != 0) x = x xor 0x11d
    }
    for (i in 255 until 512) {
      gfExp[i] = gfExp[i - 255]
    }
  }

  private data class BlockGroup(val count: Int, val dataLen: Int, val ecLen: Int)
  private data class VersionSpec(val totalDataBytes: Int, val groups: List<BlockGroup>)

  private val versionsM = listOf<VersionSpec?>(
    null,
    VersionSpec(16, listOf(BlockGroup(1, 16, 10))),
    VersionSpec(28, listOf(BlockGroup(1, 28, 16))),
    VersionSpec(44, listOf(BlockGroup(1, 44, 26))),
    VersionSpec(64, listOf(BlockGroup(2, 32, 18))),
    VersionSpec(86, listOf(BlockGroup(2, 43, 24))),
    VersionSpec(108, listOf(BlockGroup(4, 27, 16))),
    VersionSpec(124, listOf(BlockGroup(4, 31, 18))),
    VersionSpec(154, listOf(BlockGroup(2, 38, 22), BlockGroup(2, 39, 22))),
    VersionSpec(182, listOf(BlockGroup(3, 36, 22), BlockGroup(2, 37, 22))),
    VersionSpec(216, listOf(BlockGroup(4, 43, 26), BlockGroup(1, 44, 26))),
    VersionSpec(254, listOf(BlockGroup(1, 50, 30), BlockGroup(4, 51, 30))),
    VersionSpec(290, listOf(BlockGroup(6, 36, 22), BlockGroup(2, 37, 22))),
    VersionSpec(334, listOf(BlockGroup(8, 37, 22), BlockGroup(1, 38, 22))),
    VersionSpec(365, listOf(BlockGroup(4, 40, 24), BlockGroup(5, 41, 24))),
    VersionSpec(415, listOf(BlockGroup(5, 41, 24), BlockGroup(5, 42, 24))),
    VersionSpec(453, listOf(BlockGroup(7, 45, 28), BlockGroup(3, 46, 28))),
    VersionSpec(507, listOf(BlockGroup(10, 46, 28), BlockGroup(1, 47, 28))),
    VersionSpec(563, listOf(BlockGroup(9, 43, 26), BlockGroup(4, 44, 26))),
  )

  private val alignPos = listOf(
    emptyList(),
    emptyList(),
    listOf(6, 18),
    listOf(6, 22),
    listOf(6, 26),
    listOf(6, 30),
    listOf(6, 34),
    listOf(6, 22, 38),
    listOf(6, 24, 42),
    listOf(6, 26, 46),
    listOf(6, 28, 50),
    listOf(6, 30, 54),
    listOf(6, 32, 58),
    listOf(6, 34, 62),
    listOf(6, 26, 46, 66),
    listOf(6, 26, 48, 70),
    listOf(6, 26, 50, 74),
    listOf(6, 30, 54, 78),
    listOf(6, 30, 56, 82),
  )

  private fun gfMul(a: Int, b: Int): Int =
    if (a == 0 || b == 0) 0 else gfExp[gfLog[a] + gfLog[b]]

  private fun rsComputeEc(dataBytes: IntArray, ecLen: Int): IntArray {
    var gen = intArrayOf(1)
    for (i in 0 until ecLen) {
      val next = IntArray(gen.size + 1)
      val factor = gfExp[i]
      for (j in gen.indices) {
        next[j] = next[j] xor gen[j]
        next[j + 1] = next[j + 1] xor gfMul(gen[j], factor)
      }
      gen = next
    }
    val work = IntArray(dataBytes.size + ecLen)
    dataBytes.copyInto(work)
    for (i in dataBytes.indices) {
      val lead = work[i]
      if (lead != 0) {
        for (j in 1 until gen.size) {
          work[i + j] = work[i + j] xor gfMul(gen[j], lead)
        }
      }
    }
    return work.copyOfRange(dataBytes.size, dataBytes.size + ecLen)
  }

  private fun bchBits(value: Int, poly: Int, shift: Int, mask: Int): Int {
    var d = value shl shift
    val msbPoly = (ln(poly.toDouble()) / ln(2.0)).toInt()
    while (d > 0) {
      val msbD = (ln(d.toDouble()) / ln(2.0)).toInt()
      if (msbD < msbPoly) break
      d = d xor (poly shl (msbD - msbPoly))
    }
    return ((value shl shift) or d) xor mask
  }

  fun encode(text: String): Array<BooleanArray>? {
    val rawBytes = text.toByteArray(Charsets.UTF_8)
    var version = 0
    for (v in 1 until versionsM.size) {
      val headerBits = if (v >= 10) 20 else 12
      val capBytes = versionsM[v]!!.totalDataBytes
      if (ceil((headerBits + rawBytes.size * 8) / 8.0).toInt() <= capBytes) {
        version = v
        break
      }
    }
    if (version == 0) return null

    val spec = versionsM[version]!!
    val bits = ArrayList<Int>(spec.totalDataBytes * 8)
    fun pushBits(valInt: Int, len: Int) {
      for (i in len - 1 downTo 0) bits.add((valInt ushr i) and 1)
    }

    pushBits(0b0100, 4)
    pushBits(rawBytes.size, if (version >= 10) 16 else 8)
    for (b in rawBytes) pushBits(b.toInt() and 0xFF, 8)

    val maxDataBits = spec.totalDataBytes * 8
    var terminator = 0
    while (terminator < 4 && bits.size < maxDataBits) {
      bits.add(0)
      terminator++
    }
    while (bits.size % 8 != 0) bits.add(0)
    val padBytes = intArrayOf(0xEC, 0x11)
    var padIdx = 0
    while (bits.size < maxDataBits) {
      pushBits(padBytes[padIdx % 2], 8)
      padIdx++
    }

    val dataBytes = IntArray(spec.totalDataBytes)
    for (i in 0 until spec.totalDataBytes) {
      var b = 0
      for (bit in 0 until 8) {
        b = (b shl 1) or bits[i * 8 + bit]
      }
      dataBytes[i] = b
    }

    val dataBlocks = mutableListOf<IntArray>()
    val ecBlocks = mutableListOf<IntArray>()
    var offset = 0
    for (grp in spec.groups) {
      repeat(grp.count) {
        val slice = dataBytes.copyOfRange(offset, offset + grp.dataLen)
        offset += grp.dataLen
        dataBlocks.add(slice)
        ecBlocks.add(rsComputeEc(slice, grp.ecLen))
      }
    }

    val interleaved = mutableListOf<Int>()
    val maxDataLen = dataBlocks.maxOf { it.size }
    for (i in 0 until maxDataLen) {
      for (blk in dataBlocks) if (i < blk.size) interleaved.add(blk[i])
    }
    val maxEcLen = ecBlocks.maxOf { it.size }
    for (i in 0 until maxEcLen) {
      for (blk in ecBlocks) if (i < blk.size) interleaved.add(blk[i])
    }

    val size = version * 4 + 17
    val grid = Array(size) { IntArray(size) { -1 } }
    val fixed = Array(size) { BooleanArray(size) }

    fun setModule(r: Int, c: Int, value: Boolean, isFixed: Boolean = true) {
      if (r !in 0 until size || c !in 0 until size) return
      grid[r][c] = if (value) 1 else 0
      if (isFixed) fixed[r][c] = true
    }

    fun drawFinder(topR: Int, leftC: Int) {
      for (dr in -1..7) {
        for (dc in -1..7) {
          val r = topR + dr
          val c = leftC + dc
          if (r !in 0 until size || c !in 0 until size) continue
          val inBox = dr in 0..6 && dc in 0..6
          val onBorder = dr == 0 || dr == 6 || dc == 0 || dc == 6
          val inCore = dr in 2..4 && dc in 2..4
          setModule(r, c, inBox && (onBorder || inCore), true)
        }
      }
    }

    drawFinder(0, 0)
    drawFinder(0, size - 7)
    drawFinder(size - 7, 0)

    for (i in 8 until size - 8) {
      if (!fixed[6][i]) setModule(6, i, i % 2 == 0, true)
      if (!fixed[i][6]) setModule(i, 6, i % 2 == 0, true)
    }

    val coords = alignPos[version]
    for (rc in coords) {
      for (cc in coords) {
        if (fixed[rc][cc]) continue
        for (dr in -2..2) {
          for (dc in -2..2) {
            val onEdge = abs(dr) == 2 || abs(dc) == 2 || (dr == 0 && dc == 0)
            setModule(rc + dr, cc + dc, onEdge, true)
          }
        }
      }
    }

    setModule(size - 8, 8, true, true)

    for (i in 0 until 9) {
      if (i != 6) {
        fixed[8][i] = true
        fixed[i][8] = true
      }
    }
    for (i in 0 until 8) {
      fixed[8][size - 1 - i] = true
      fixed[size - 1 - i][8] = true
    }

    if (version >= 7) {
      val verInfo = bchBits(version, 0x1F25, 12, 0)
      for (i in 0 until 18) {
        val bit = ((verInfo ushr i) and 1) == 1
        val r = i / 3
        val c = size - 11 + (i % 3)
        setModule(r, c, bit, true)
        setModule(c, r, bit, true)
      }
    }

    val codeBits = ArrayList<Int>(interleaved.size * 8)
    for (b in interleaved) {
      for (k in 7 downTo 0) codeBits.add((b ushr k) and 1)
    }

    var bitIdx = 0
    var upward = true
    var col = size - 1
    while (col >= 1) {
      if (col == 6) col--
      for (step in 0 until size) {
        val r = if (upward) size - 1 - step else step
        for (dc in 0..1) {
          val c = col - dc
          if (c >= 0 && !fixed[r][c]) {
            grid[r][c] = if (bitIdx < codeBits.size) codeBits[bitIdx++] else 0
          }
        }
      }
      upward = !upward
      col -= 2
    }

    val maskCheck: (Int, Int, Int) -> Boolean = { maskIdx, r, c ->
      when (maskIdx) {
        0 -> (r + c) % 2 == 0
        1 -> r % 2 == 0
        2 -> c % 3 == 0
        3 -> (r + c) % 3 == 0
        4 -> ((r / 2) + (c / 3)) % 2 == 0
        5 -> ((r * c) % 2 + (r * c) % 3) == 0
        6 -> (((r * c) % 2 + (r * c) % 3) % 2) == 0
        else -> (((r + c) % 2 + (r * c) % 3) % 2) == 0
      }
    }

    fun applyMaskAndFormat(maskIdx: Int): Array<IntArray> {
      val out = Array(size) { r -> grid[r].clone() }
      for (r in 0 until size) {
        for (c in 0 until size) {
          if (!fixed[r][c] && maskCheck(maskIdx, r, c)) {
            out[r][c] = out[r][c] xor 1
          }
        }
      }
      val fmt = bchBits((0b00 shl 3) or maskIdx, 0x537, 10, 0x5412)
      for (i in 0 until 15) {
        val bit = (fmt ushr i) and 1
        when {
          i < 6 -> out[i][8] = bit
          i == 6 -> out[7][8] = bit
          i == 7 -> out[8][8] = bit
          i == 8 -> out[8][7] = bit
          else -> out[8][14 - i] = bit
        }
        if (i < 8) out[8][size - 1 - i] = bit
        else out[size - 15 + i][8] = bit
      }
      return out
    }

    fun penaltyScore(mat: Array<IntArray>): Int {
      var score = 0
      for (r in 0 until size) {
        var runColor = mat[r][0]
        var runLen = 1
        for (c in 1 until size) {
          if (mat[r][c] == runColor) runLen++
          else {
            if (runLen >= 5) score += 3 + (runLen - 5)
            runColor = mat[r][c]
            runLen = 1
          }
        }
        if (runLen >= 5) score += 3 + (runLen - 5)
      }
      for (c in 0 until size) {
        var runColor = mat[0][c]
        var runLen = 1
        for (r in 1 until size) {
          if (mat[r][c] == runColor) runLen++
          else {
            if (runLen >= 5) score += 3 + (runLen - 5)
            runColor = mat[r][c]
            runLen = 1
          }
        }
        if (runLen >= 5) score += 3 + (runLen - 5)
      }
      for (r in 0 until size - 1) {
        for (c in 0 until size - 1) {
          val sum = mat[r][c] + mat[r][c + 1] + mat[r + 1][c] + mat[r + 1][c + 1]
          if (sum == 0 || sum == 4) score += 3
        }
      }
      return score
    }

    var bestMat = applyMaskAndFormat(0)
    var bestScore = penaltyScore(bestMat)
    for (m in 1 until 8) {
      val candidate = applyMaskAndFormat(m)
      val sc = penaltyScore(candidate)
      if (sc < bestScore) {
        bestScore = sc
        bestMat = candidate
      }
    }

    return Array(size) { r -> BooleanArray(size) { c -> bestMat[r][c] == 1 } }
  }
}
