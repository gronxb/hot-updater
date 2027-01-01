#include "include/HotUpdaterPatch.h"

#include <climits>
#include <cstdint>
#include <string>

#include <algorithm>
#include <bzlib.h>
#include <cerrno>
#include <compression.h>
#include <cstdio>
#include <cstring>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#include <vector>

namespace {
constexpr size_t kChunkSize = 64 * 1024;

int64_t ReadOfft(const uint8_t *bytes) {
  uint64_t value = 0;
  for (size_t index = 0; index < 8; index += 1) {
    value |= (static_cast<uint64_t>(bytes[index]) << (index * 8));
  }

  if ((value & (1ULL << 63)) == 0) {
    return static_cast<int64_t>(value);
  }

  return -static_cast<int64_t>(value & ~(1ULL << 63));
}

bool CheckedAddInt64(int64_t left, int64_t right, int64_t *result) {
  if ((right > 0 && left > INT64_MAX - right) ||
      (right < 0 && left < INT64_MIN - right)) {
    return false;
  }
  *result = left + right;
  return true;
}

// Reads the decompressed control, diff and extra bytes that follow the header.
class PatchReader {
 public:
  virtual ~PatchReader() = default;
  // The caller closes `file` once it has read all it needs.
  virtual bool Open(FILE *file, const char **error) = 0;
  virtual bool ReadExactly(void *buffer, size_t length, const char **error) = 0;
};

class BzipPatchReader final : public PatchReader {
 public:
  ~BzipPatchReader() override {
    if (bz2_ != nullptr) {
      int bz2err = BZ_OK;
      BZ2_bzReadClose(&bz2err, bz2_);
    }
  }

  bool Open(FILE *file, const char **error) override {
    int bz2err = BZ_OK;
    bz2_ = BZ2_bzReadOpen(&bz2err, file, 0, 0, nullptr, 0);
    if (bz2_ == nullptr || bz2err != BZ_OK) {
      if (error) {
        *error = "Failed to initialize bzip stream";
      }
      return false;
    }
    return true;
  }

  bool ReadExactly(void *buffer, size_t length, const char **error) override {
    auto *bytes = reinterpret_cast<uint8_t *>(buffer);
    size_t offset = 0;

    while (offset < length) {
      int bz2err = BZ_OK;
      int request = static_cast<int>(
          std::min<size_t>(length - offset, static_cast<size_t>(INT_MAX)));
      int read = BZ2_bzRead(&bz2err, bz2_, bytes + offset, request);
      if (bz2err != BZ_OK && bz2err != BZ_STREAM_END) {
        if (error) {
          *error = "Failed to read bzip stream";
        }
        return false;
      }

      if (read <= 0) {
        if (error) {
          *error = "Unexpected end of ENDSLEY/BSDIFF43 stream";
        }
        return false;
      }

      offset += static_cast<size_t>(read);
      if (bz2err == BZ_STREAM_END && offset < length) {
        if (error) {
          *error = "Unexpected end of ENDSLEY/BSDIFF43 stream";
        }
        return false;
      }
    }

    return true;
  }

 private:
  BZFILE *bz2_ = nullptr;
};

// The system decoder, as BrotliFileDecompressor uses. Where the system has no
// Brotli decoder, Open fails and the file is downloaded instead.
class BrotliPatchReader final : public PatchReader {
 public:
  ~BrotliPatchReader() override {
    if (isOpen_) {
      compression_stream_destroy(&stream_);
    }
  }

  bool Open(FILE *file, const char **error) override {
    if (compression_stream_init(&stream_, COMPRESSION_STREAM_DECODE,
                                COMPRESSION_BROTLI) != COMPRESSION_STATUS_OK) {
      if (error) {
        *error = "Failed to initialize Brotli stream";
      }
      return false;
    }
    isOpen_ = true;
    file_ = file;
    input_.resize(kChunkSize);
    output_.resize(kChunkSize);
    stream_.src_ptr = input_.data();
    stream_.src_size = 0;
    return true;
  }

  bool ReadExactly(void *buffer, size_t length, const char **error) override {
    auto *bytes = reinterpret_cast<uint8_t *>(buffer);
    while (length > 0) {
      if (position_ == available_ && !Decode(error)) {
        return false;
      }
      size_t count = std::min(length, available_ - position_);
      memcpy(bytes, output_.data() + position_, count);
      position_ += count;
      bytes += count;
      length -= count;
    }
    return true;
  }

 private:
  // Refills output_ with at least one byte.
  bool Decode(const char **error) {
    position_ = 0;
    available_ = 0;
    while (!reachedEnd_) {
      if (stream_.src_size == 0 && !inputEnded_) {
        size_t read = fread(input_.data(), 1, input_.size(), file_);
        if (read == 0 && ferror(file_) != 0) {
          return Fail(error, "Failed to read Brotli stream");
        }
        inputEnded_ = read == 0;
        stream_.src_ptr = input_.data();
        stream_.src_size = read;
      }
      stream_.dst_ptr = output_.data();
      stream_.dst_size = output_.size();
      compression_status status = compression_stream_process(
          &stream_, inputEnded_ ? COMPRESSION_STREAM_FINALIZE : 0);
      if (status == COMPRESSION_STATUS_ERROR) {
        return Fail(error, "Failed to read Brotli stream");
      }
      reachedEnd_ = status == COMPRESSION_STATUS_END;
      available_ = output_.size() - stream_.dst_size;
      if (available_ > 0) {
        return true;
      }
      if (inputEnded_) {
        break;
      }
    }
    return Fail(error, "Unexpected end of ENDSLEY/BSDIFF43 stream");
  }

  static bool Fail(const char **error, const char *message) {
    if (error) {
      *error = message;
    }
    return false;
  }

  compression_stream stream_{};
  bool isOpen_ = false;
  FILE *file_ = nullptr;
  std::vector<uint8_t> input_;
  std::vector<uint8_t> output_;
  size_t position_ = 0;
  size_t available_ = 0;
  bool inputEnded_ = false;
  bool reachedEnd_ = false;
};

bool WriteAll(FILE *file, const uint8_t *buffer, size_t length, const char **error) {
  size_t written = 0;
  while (written < length) {
    size_t result = fwrite(buffer + written, 1, length - written, file);
    if (result == 0) {
      if (error) {
        *error = "Failed to write patch output";
      }
      return false;
    }
    written += result;
  }
  return true;
}

bool ReadBaseAt(int baseFd,
                off_t baseSize,
                int64_t offset,
                uint8_t *target,
                size_t count,
                const char **error) {
  memset(target, 0, count);
  if (count == 0 || offset >= baseSize ||
      offset > INT64_MAX - static_cast<int64_t>(count) ||
      offset + static_cast<int64_t>(count) <= 0) {
    return true;
  }

  int64_t validStart = std::max<int64_t>(offset, 0);
  int64_t validEnd = std::min<int64_t>(
      offset + static_cast<int64_t>(count),
      static_cast<int64_t>(baseSize));
  if (validStart >= validEnd) {
    return true;
  }

  size_t targetOffset = static_cast<size_t>(validStart - offset);
  size_t validLength = static_cast<size_t>(validEnd - validStart);
  size_t totalRead = 0;
  while (totalRead < validLength) {
    ssize_t read = pread(
        baseFd,
        target + targetOffset + totalRead,
        validLength - totalRead,
        static_cast<off_t>(validStart + static_cast<int64_t>(totalRead)));
    if (read <= 0) {
      if (error) {
        *error = "Failed to read base file";
      }
      return false;
    }
    totalRead += static_cast<size_t>(read);
  }
  return true;
}

int ApplyPatch(PatchReader &reader, const char *patchPath, const char *basePath,
               const char *outputPath, const char **error) {
  FILE *patchFile = nullptr;
  FILE *outputFile = nullptr;
  int baseFd = -1;
  bool success = false;
  const std::string tempOutputPath = std::string(outputPath) + ".tmp";

  auto cleanup = [&]() {
    if (patchFile != nullptr) {
      fclose(patchFile);
      patchFile = nullptr;
    }
    if (baseFd >= 0) {
      close(baseFd);
      baseFd = -1;
    }
    if (outputFile != nullptr) {
      fclose(outputFile);
      outputFile = nullptr;
    }
    if (!success) {
      unlink(tempOutputPath.c_str());
    }
  };

  auto fail = [&](const char *patchError) {
    if (error) {
      *error = patchError;
    }
    cleanup();
    return 0;
  };

  patchFile = fopen(patchPath, "rb");
  if (patchFile == nullptr) {
    return fail("Failed to open patch file");
  }

  uint8_t header[24];
  if (fread(header, 1, sizeof(header), patchFile) != sizeof(header)) {
    return fail("Invalid ENDSLEY/BSDIFF43 header");
  }

  if (memcmp(header, "ENDSLEY/BSDIFF43", 16) != 0) {
    return fail("Invalid ENDSLEY/BSDIFF43 header");
  }

  int64_t newSize = ReadOfft(header + 16);

  if (newSize < 0) {
    return fail("Negative ENDSLEY/BSDIFF43 target size");
  }

  if (static_cast<uint64_t>(newSize) > SIZE_MAX) {
    return fail("Target file is too large");
  }

  baseFd = open(basePath, O_RDONLY);
  if (baseFd < 0) {
    return fail("Failed to open base file");
  }

  struct stat baseStat {};
  if (fstat(baseFd, &baseStat) != 0) {
    return fail("Failed to stat base file");
  }

  unlink(tempOutputPath.c_str());
  outputFile = fopen(tempOutputPath.c_str(), "wb");
  if (outputFile == nullptr) {
    return fail("Failed to open patch output file");
  }

  if (!reader.Open(patchFile, error)) {
    cleanup();
    return 0;
  }

  std::vector<uint8_t> diffBuffer(kChunkSize);
  std::vector<uint8_t> baseBuffer(kChunkSize);
  std::vector<uint8_t> outputBuffer(kChunkSize);
  int64_t outputPos = 0;
  int64_t oldPos = 0;

  while (outputPos < newSize) {
    uint8_t controlBytes[24];
    if (!reader.ReadExactly(controlBytes, sizeof(controlBytes), error)) {
      cleanup();
      return 0;
    }

    int64_t addLen = ReadOfft(controlBytes);
    int64_t copyLen = ReadOfft(controlBytes + 8);
    int64_t seekLen = ReadOfft(controlBytes + 16);

    if (addLen < 0 || copyLen < 0) {
      return fail("Negative add/copy length in control block");
    }

    int64_t remainingOutput = newSize - outputPos;

    if (addLen > remainingOutput || copyLen > remainingOutput - addLen) {
      return fail("ENDSLEY/BSDIFF43 stream is truncated");
    }

    size_t remainingAdd = static_cast<size_t>(addLen);
    while (remainingAdd > 0) {
      size_t chunkSize = std::min<size_t>(remainingAdd, kChunkSize);
      if (!reader.ReadExactly(diffBuffer.data(), chunkSize, error) ||
          !ReadBaseAt(baseFd, baseStat.st_size, oldPos, baseBuffer.data(), chunkSize, error)) {
        cleanup();
        return 0;
      }

      for (size_t index = 0; index < chunkSize; index += 1) {
        outputBuffer[index] = static_cast<uint8_t>(
            (diffBuffer[index] + baseBuffer[index]) & 0xFF);
      }

      if (!WriteAll(outputFile, outputBuffer.data(), chunkSize, error)) {
        cleanup();
        return 0;
      }

      int64_t nextOldPos = 0;
      if (!CheckedAddInt64(oldPos, static_cast<int64_t>(chunkSize), &nextOldPos)) {
        return fail("Old file seek overflow");
      }
      oldPos = nextOldPos;
      outputPos += static_cast<int64_t>(chunkSize);
      remainingAdd -= chunkSize;
    }

    size_t remainingCopy = static_cast<size_t>(copyLen);
    while (remainingCopy > 0) {
      size_t chunkSize = std::min<size_t>(remainingCopy, kChunkSize);
      if (!reader.ReadExactly(diffBuffer.data(), chunkSize, error) ||
          !WriteAll(outputFile, diffBuffer.data(), chunkSize, error)) {
        cleanup();
        return 0;
      }
      outputPos += static_cast<int64_t>(chunkSize);
      remainingCopy -= chunkSize;
    }

    int64_t nextOldPos = 0;
    if (!CheckedAddInt64(oldPos, seekLen, &nextOldPos)) {
      return fail("Old file seek overflow");
    }
    oldPos = nextOldPos;
  }

  if (fclose(outputFile) != 0) {
    outputFile = nullptr;
    return fail("Failed to close patch output file");
  }
  outputFile = nullptr;

  if (rename(tempOutputPath.c_str(),
             outputPath) != 0) {
    return fail("Failed to move patch output file");
  }

  success = true;
  cleanup();
  return 1;
}
}  // namespace

extern "C" int HotUpdaterApplyPatch(const char *patchPath, const char *basePath,
                                   const char *outputPath, const char **error) {
  BzipPatchReader reader;
  return ApplyPatch(reader, patchPath, basePath, outputPath, error);
}

extern "C" int HotUpdaterApplyBrotliPatch(const char *patchPath, const char *basePath,
                                         const char *outputPath, const char **error) {
  BrotliPatchReader reader;
  return ApplyPatch(reader, patchPath, basePath, outputPath, error);
}
