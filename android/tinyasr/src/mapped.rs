//! A model as it lies, uncompressed, inside the APK: mapped instead of read, so loading doesn't hold a second copy of
//! it in memory.

use std::ffi::c_void;
use std::io::Error;
use std::ptr::null_mut;

/// A read-only view of `length` bytes of a file, from `offset`.
pub struct Mapped {
    page: *mut c_void, // the mapping starts on a page, `skip` bytes before the model
    skip: usize,
    length: usize,
}

impl Mapped {
    pub fn new(fd: i32, offset: i64, length: i64) -> Result<Mapped, String> {
        let (Ok(from), Ok(length)) = (usize::try_from(offset), usize::try_from(length)) else {
            return Err(format!("bad place in the APK: {length} bytes at {offset}"));
        };
        if length == 0 {
            return Err("empty file".into());
        }
        // SAFETY: only asks for a number.
        let page_size = unsafe { libc::sysconf(libc::_SC_PAGESIZE) }.max(1) as usize;
        let skip = from % page_size;
        let start = libc::off_t::try_from(from - skip).map_err(|_| "too far into the APK")?;
        // SAFETY: a new private read-only mapping, at an address the kernel chooses.
        let page = unsafe { libc::mmap(null_mut(), skip + length, libc::PROT_READ, libc::MAP_PRIVATE, fd, start) };
        if page == libc::MAP_FAILED {
            return Err(format!("cannot map it: {}", Error::last_os_error()));
        }
        Ok(Mapped { page, skip, length })
    }

    pub fn bytes(&self) -> &[u8] {
        // SAFETY: `new` mapped skip + length bytes, they stay until the drop, and an installed APK never changes.
        unsafe { std::slice::from_raw_parts(self.page.cast::<u8>().add(self.skip), self.length) }
    }
}

impl Drop for Mapped {
    fn drop(&mut self) {
        // SAFETY: the mapping `new` made.
        unsafe { libc::munmap(self.page, self.skip + self.length) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::fd::AsRawFd;

    #[test]
    fn maps_from_any_offset() {
        let path = std::env::temp_dir().join(format!("mapped-{}", std::process::id()));
        let data: Vec<u8> = (0..100_000u32).map(|i| (i % 251) as u8).collect();
        std::fs::write(&path, &data).unwrap();
        let file = std::fs::File::open(&path).unwrap();
        for (offset, length) in [(0, 100_000), (1, 10), (4096, 4096), (70_001, 29_999)] {
            let part = Mapped::new(file.as_raw_fd(), offset, length).unwrap();
            assert_eq!(part.bytes(), &data[offset as usize..(offset + length) as usize]);
        }
        assert!(Mapped::new(file.as_raw_fd(), 0, 0).is_err());
        assert!(Mapped::new(file.as_raw_fd(), -1, 10).is_err());
        assert!(Mapped::new(-1, 0, 10).is_err());
        std::fs::remove_file(path).unwrap();
    }
}
