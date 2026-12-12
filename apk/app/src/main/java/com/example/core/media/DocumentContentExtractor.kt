package com.example.core.media

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.util.zip.ZipInputStream
import org.xmlpull.v1.XmlPullParser
import org.xmlpull.v1.XmlPullParserFactory

object DocumentContentExtractor {
  const val MAX_DOCUMENT_BYTES = 15L * 1024L * 1024L
  const val MAX_SINGLE_XML_ENTRY_BYTES = 6 * 1024 * 1024
  const val MAX_TOTAL_XML_BYTES = 16L * 1024L * 1024L
  const val MAX_EXTRACTED_CHARS = 85_000

  val LEGACY_BINARY_OFFICE_EXTS = setOf("doc", "xls", "ppt")
  val OOXML_EXTS = setOf("docx", "xlsx", "pptx")

  fun legacyOfficeUnsupportedMessage(ext: String): String {
    val cleanExt = ext.lowercase().trimStart('.')
    val suggested =
      when (cleanExt) {
        "doc" -> ".docx atau .pdf"
        "xls" -> ".xlsx atau .csv"
        "ppt" -> ".pptx atau .pdf"
        else -> "format modern (.docx/.xlsx/.pptx/.pdf)"
      }
    return "Format .$cleanExt Office biner lama belum didukung; simpan sebagai $suggested."
  }

  fun extractOoxmlText(
    inputStream: InputStream,
    extension: String,
    fileName: String = "document.$extension",
    maxChars: Int = MAX_EXTRACTED_CHARS,
  ): Result<String> =
    runCatching {
      val ext = extension.lowercase().trimStart('.')
      if (ext in LEGACY_BINARY_OFFICE_EXTS) {
        error(legacyOfficeUnsupportedMessage(ext))
      }
      require(ext in OOXML_EXTS) { "Ekstensi dokumen .$ext tidak mendukung ekstraksi OOXML." }

      val xmlEntries = linkedMapOf<String, ByteArray>()
      var cumulativeXmlBytes = 0L
      var totalEntryCount = 0

      ZipInputStream(inputStream).use { zis ->
        var entry = zis.nextEntry
        while (entry != null) {
          totalEntryCount += 1
          if (totalEntryCount > 2_000) {
            error("Arsip $fileName memiliki terlalu banyak entri internal.")
          }
          val rawName = entry.name.replace('\\', '/').trimStart('/')
          if (!entry.isDirectory && isSafeZipEntryPath(rawName) && isRelevantOoxmlEntry(ext, rawName)) {
            val remaining = (MAX_TOTAL_XML_BYTES - cumulativeXmlBytes)
              .coerceAtMost(MAX_SINGLE_XML_ENTRY_BYTES.toLong())
              .toInt()
            if (remaining <= 0) {
              error("Ukuran XML internal pada $fileName melebihi batas aman.")
            }
            val entryBytes = readBoundedEntry(zis, remaining)
              ?: error("Ukuran konten XML $rawName pada $fileName melebihi batas aman.")
            cumulativeXmlBytes += entryBytes.size.toLong()
            xmlEntries[rawName] = entryBytes
          }
          zis.closeEntry()
          entry = zis.nextEntry
        }
      }

      if (totalEntryCount == 0 || xmlEntries.isEmpty()) {
        error("File .$ext tidak memiliki struktur XML Office yang valid atau korup.")
      }

      val extracted =
        when (ext) {
          "docx" -> extractDocxText(xmlEntries, fileName)
          "xlsx" -> extractXlsxText(xmlEntries, fileName)
          "pptx" -> extractPptxText(xmlEntries, fileName)
          else -> error("Format .$ext tidak didukung.")
        }

      extracted.trim().take(maxChars)
    }

  private fun isSafeZipEntryPath(path: String): Boolean {
    if (path.isBlank() || path.startsWith("/") || path.contains('\u0000')) return false
    return path.split('/').none { it == ".." || it.contains("..") }
  }

  private fun isRelevantOoxmlEntry(ext: String, path: String): Boolean {
    val lower = path.lowercase()
    return when (ext) {
      "docx" ->
        lower == "word/document.xml" ||
          (lower.startsWith("word/header") && lower.endsWith(".xml")) ||
          (lower.startsWith("word/footer") && lower.endsWith(".xml"))
      "xlsx" ->
        lower == "xl/sharedstrings.xml" ||
          lower == "xl/workbook.xml" ||
          (lower.startsWith("xl/worksheets/sheet") && lower.endsWith(".xml"))
      "pptx" ->
        (lower.startsWith("ppt/slides/slide") && lower.endsWith(".xml")) ||
          (lower.startsWith("ppt/notesslides/notesslide") && lower.endsWith(".xml"))
      else -> false
    }
  }

  private fun readBoundedEntry(zis: InputStream, maxBytes: Int): ByteArray? {
    val buf = ByteArray(8192)
    val out = ByteArrayOutputStream()
    var total = 0
    while (true) {
      val read = zis.read(buf)
      if (read < 0) break
      if (read == 0) continue
      if (total + read > maxBytes) return null
      out.write(buf, 0, read)
      total += read
    }
    return out.toByteArray()
  }

  private fun extractDocxText(entries: Map<String, ByteArray>, fileName: String): String {
    val orderedKeys =
      entries.keys.sortedWith(
        compareBy<String>(
          { key ->
            val low = key.lowercase()
            when {
              low.startsWith("word/header") -> 0
              low == "word/document.xml" -> 1
              else -> 2
            }
          },
          { extractTrailingNumber(it) },
          { it },
        ),
      )
    val sections = mutableListOf<String>()
    for (key in orderedKeys) {
      val bytes = entries[key] ?: continue
      val text = parseDocxXml(bytes).trim()
      if (text.isNotEmpty()) {
        sections += text
      }
    }
    if (sections.isEmpty()) {
      return "DOKUMEN WORD: $fileName (dokumen valid, namun tidak ada teks paragraf yang terbaca)"
    }
    return "DOKUMEN WORD: $fileName\n\n${sections.joinToString("\n\n")}"
  }

  internal fun parseDocxXml(xmlBytes: ByteArray): String {
    val parser = createXmlParser(xmlBytes)
    val sb = StringBuilder()
    var inParagraph = false
    var paragraphHasText = false
    var inCell = false
    var cellHasText = false

    var event = parser.eventType
    while (event != XmlPullParser.END_DOCUMENT) {
      when (event) {
        XmlPullParser.START_TAG -> {
          when (localTagName(parser)) {
            "p" -> {
              inParagraph = true
              paragraphHasText = false
            }
            "tc" -> {
              inCell = true
              cellHasText = false
            }
            "t", "delText", "instrText" -> {
              val txt = runCatching { parser.nextText() }.getOrNull().orEmpty()
              if (txt.isNotEmpty()) {
                sb.append(txt)
                if (inParagraph) paragraphHasText = true
                if (inCell) cellHasText = true
              }
            }
            "tab" -> sb.append('\t')
            "br", "cr" -> sb.append('\n')
          }
        }
        XmlPullParser.END_TAG -> {
          when (localTagName(parser)) {
            "tc" -> {
              if (inCell && cellHasText) {
                sb.append(" | ")
              }
              inCell = false
              cellHasText = false
            }
            "tr" -> {
              if (sb.isNotEmpty() && sb.last() != '\n') sb.append('\n')
            }
            "p" -> {
              if (inParagraph && paragraphHasText && !inCell) {
                if (sb.isNotEmpty() && sb.last() != '\n') sb.append('\n')
              } else if (inParagraph && paragraphHasText && inCell) {
                sb.append(' ')
              }
              inParagraph = false
              paragraphHasText = false
            }
          }
        }
      }
      event = parser.next()
    }
    return sb.toString().replace(Regex(" \\| (?=\n|$)"), "").trim()
  }

  private fun extractXlsxText(entries: Map<String, ByteArray>, fileName: String): String {
    val sharedStringsKey = entries.keys.firstOrNull { it.equals("xl/sharedStrings.xml", ignoreCase = true) }
    val sharedStrings =
      sharedStringsKey?.let { key ->
        entries[key]?.let { parseSharedStringsXml(it) }
      }.orEmpty()

    val sheetNamesByRid =
      entries.keys
        .firstOrNull { it.equals("xl/workbook.xml", ignoreCase = true) }
        ?.let { entries[it]?.let(::parseWorkbookSheetNames) }
        .orEmpty()

    val sheetKeys =
      entries.keys
        .filter { it.lowercase().startsWith("xl/worksheets/sheet") && it.lowercase().endsWith(".xml") }
        .sortedBy { extractTrailingNumber(it) }

    if (sheetKeys.isEmpty()) {
      return "SPREADSHEET XLSX: $fileName (tidak ditemukan worksheet)"
    }

    val parts = mutableListOf<String>()
    sheetKeys.forEachIndexed { idx, key ->
      val sheetTitle = sheetNamesByRid.getOrNull(idx)?.takeIf { it.isNotBlank() } ?: "Sheet ${idx + 1}"
      val sheetBytes = entries[key] ?: return@forEachIndexed
      val rowsText = parseXlsxSheetXml(sheetBytes, sharedStrings)
      parts += "=== $sheetTitle ===\n${rowsText.ifBlank { "(Sheet kosong)" }}"
    }
    return "SPREADSHEET XLSX: $fileName\n\n${parts.joinToString("\n\n")}"
  }

  internal fun parseSharedStringsXml(xmlBytes: ByteArray): List<String> {
    val parser = createXmlParser(xmlBytes)
    val result = mutableListOf<String>()
    var inSi = false
    val current = StringBuilder()

    var event = parser.eventType
    while (event != XmlPullParser.END_DOCUMENT) {
      when (event) {
        XmlPullParser.START_TAG -> {
          when (localTagName(parser)) {
            "si" -> {
              inSi = true
              current.setLength(0)
            }
            "t" -> if (inSi) {
              current.append(runCatching { parser.nextText() }.getOrNull().orEmpty())
            }
          }
        }
        XmlPullParser.END_TAG -> {
          if (localTagName(parser) == "si") {
            result += current.toString()
            inSi = false
          }
        }
      }
      event = parser.next()
    }
    return result
  }

  private fun parseWorkbookSheetNames(xmlBytes: ByteArray): List<String> {
    val parser = createXmlParser(xmlBytes)
    val names = mutableListOf<String>()
    var event = parser.eventType
    while (event != XmlPullParser.END_DOCUMENT) {
      if (event == XmlPullParser.START_TAG && localTagName(parser) == "sheet") {
        val name = parser.getAttributeValue(null, "name").orEmpty()
        if (name.isNotBlank()) names += name
      }
      event = parser.next()
    }
    return names
  }

  internal fun parseXlsxSheetXml(
    xmlBytes: ByteArray,
    sharedStrings: List<String>,
  ): String {
    val parser = createXmlParser(xmlBytes)
    val rows = mutableListOf<String>()
    val currentCells = mutableListOf<String>()
    var inRow = false
    var cellType = ""
    val cellValue = StringBuilder()

    var event = parser.eventType
    while (event != XmlPullParser.END_DOCUMENT) {
      when (event) {
        XmlPullParser.START_TAG -> {
          when (localTagName(parser)) {
            "row" -> {
              inRow = true
              currentCells.clear()
            }
            "c" -> {
              cellType = parser.getAttributeValue(null, "t").orEmpty()
              cellValue.setLength(0)
            }
            "v", "t" -> {
              if (inRow) {
                cellValue.append(runCatching { parser.nextText() }.getOrNull().orEmpty())
              }
            }
          }
        }
        XmlPullParser.END_TAG -> {
          when (localTagName(parser)) {
            "c" -> {
              val raw = cellValue.toString()
              val resolved =
                when (cellType) {
                  "s" -> raw.toIntOrNull()?.let { idx -> sharedStrings.getOrNull(idx) } ?: raw
                  "b" -> if (raw == "1") "TRUE" else "FALSE"
                  else -> raw
                }
              currentCells += resolved.trim()
              cellType = ""
            }
            "row" -> {
              if (currentCells.any { it.isNotBlank() }) {
                rows += currentCells.joinToString("\t")
              }
              inRow = false
            }
          }
        }
      }
      event = parser.next()
    }
    return rows.joinToString("\n")
  }

  private fun extractPptxText(entries: Map<String, ByteArray>, fileName: String): String {
    val slideKeys =
      entries.keys
        .filter { it.lowercase().startsWith("ppt/slides/slide") && it.lowercase().endsWith(".xml") }
        .sortedBy { extractTrailingNumber(it) }

    if (slideKeys.isEmpty()) {
      return "PRESENTASI PPTX: $fileName (tidak ditemukan slide)"
    }

    val slides = mutableListOf<String>()
    slideKeys.forEachIndexed { idx, key ->
      val slideBytes = entries[key] ?: return@forEachIndexed
      val slideNum = extractTrailingNumber(key).takeIf { it > 0 && it != Int.MAX_VALUE } ?: (idx + 1)
      val slideText = parsePptxSlideXml(slideBytes).trim()
      val notesKey = "ppt/notesSlides/notesSlide$slideNum.xml"
      val notesText = entries[notesKey]?.let { parsePptxSlideXml(it).trim() }.orEmpty()
      val combined =
        buildString {
          append("=== SLIDE $slideNum ===\n")
          append(slideText.ifBlank { "(Slide tanpa teks)" })
          if (notesText.isNotBlank()) {
            append("\n[Catatan Pembicara]: ")
            append(notesText)
          }
        }
      slides += combined
    }
    return "PRESENTASI PPTX: $fileName\n\n${slides.joinToString("\n\n")}"
  }

  internal fun parsePptxSlideXml(xmlBytes: ByteArray): String {
    val parser = createXmlParser(xmlBytes)
    val sb = StringBuilder()
    var paragraphHasText = false

    var event = parser.eventType
    while (event != XmlPullParser.END_DOCUMENT) {
      when (event) {
        XmlPullParser.START_TAG -> {
          when (localTagName(parser)) {
            "p" -> paragraphHasText = false
            "t" -> {
              val txt = runCatching { parser.nextText() }.getOrNull().orEmpty()
              if (txt.isNotEmpty()) {
                sb.append(txt)
                paragraphHasText = true
              }
            }
            "br" -> sb.append('\n')
          }
        }
        XmlPullParser.END_TAG -> {
          if (localTagName(parser) == "p" && paragraphHasText) {
            if (sb.isNotEmpty() && sb.last() != '\n') sb.append('\n')
            paragraphHasText = false
          }
        }
      }
      event = parser.next()
    }
    return sb.toString().trim()
  }

  private fun localTagName(parser: XmlPullParser): String = parser.name.orEmpty().substringAfter(':')

  private fun createXmlParser(xmlBytes: ByteArray): XmlPullParser {
    val factory = XmlPullParserFactory.newInstance().apply {
      isNamespaceAware = false
    }
    return factory.newPullParser().apply {
      setInput(ByteArrayInputStream(xmlBytes), "UTF-8")
    }
  }

  private fun extractTrailingNumber(path: String): Int {
    val base = path.substringAfterLast('/').substringBeforeLast('.')
    val digits = base.takeLastWhile { it.isDigit() }
    return digits.toIntOrNull() ?: Int.MAX_VALUE
  }
}
