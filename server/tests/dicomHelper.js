// Builds a small uncompressed DICOM file (explicit VR, little endian).
const element = (group, el, vr, value) => {
  const data = value.length % 2 ? Buffer.concat([value, Buffer.from(' ')]) : value;
  const long = ['OB', 'OW'].includes(vr);
  const head = Buffer.alloc(long ? 12 : 8);
  head.writeUInt16LE(group, 0);
  head.writeUInt16LE(el, 2);
  head.write(vr, 4, 'latin1');
  if (long) head.writeUInt32LE(data.length, 8);
  else head.writeUInt16LE(data.length, 6);
  return Buffer.concat([head, data]);
};
const us = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};

const makeDicom = ({ rows, cols, pixels, photometric = 'MONOCHROME2', window = null, syntax = '1.2.840.10008.1.2.1' }) => {
  const uid = element(0x0002, 0x0010, 'UI', Buffer.from(`${syntax}${syntax.length % 2 ? '\0' : ''}`));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(uid.length);
  const data = Buffer.alloc(pixels.length * 2);
  pixels.forEach((p, i) => data.writeUInt16LE(p, i * 2));
  return Buffer.concat([
    Buffer.alloc(128),
    Buffer.from('DICM'),
    element(0x0002, 0x0000, 'UL', length),
    uid,
    element(0x0010, 0x0010, 'PN', Buffer.from('SECRET^PATIENT')),
    element(0x0028, 0x0002, 'US', us(1)),
    element(0x0028, 0x0004, 'CS', Buffer.from(photometric)),
    element(0x0028, 0x0010, 'US', us(rows)),
    element(0x0028, 0x0011, 'US', us(cols)),
    element(0x0028, 0x0100, 'US', us(16)),
    element(0x0028, 0x0103, 'US', us(0)),
    ...(window
      ? [element(0x0028, 0x1050, 'DS', Buffer.from(String(window[0]))), element(0x0028, 0x1051, 'DS', Buffer.from(String(window[1])))]
      : []),
    element(0x7fe0, 0x0010, 'OW', data),
  ]);
};

module.exports = { makeDicom };
