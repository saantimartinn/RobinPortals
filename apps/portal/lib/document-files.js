// Keep the original file fields compatible with existing document consumers.
function documentFiles(document) {
  return [
    ...(document.file_path ? [{ file_path: document.file_path, file_filename: document.file_filename, file_mime: document.file_mime }] : []),
    ...(Array.isArray(document.additional_files) ? document.additional_files : []),
  ];
}

module.exports = { documentFiles };
