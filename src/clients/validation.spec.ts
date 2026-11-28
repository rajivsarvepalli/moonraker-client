import { MoonrakerValidationError } from '../errors';
import {
  assertValidFilename,
  assertValidGcode,
  assertValidObjectName,
  assertValidObjectQuery,
  assertValidTemperature,
} from './validation';

describe('validation', () => {
  describe('assertValidGcode', () => {
    it('accepts a normal script', () => {
      expect(() => assertValidGcode('G28\nM114')).not.toThrow();
      expect(() => assertValidGcode('\tG28')).not.toThrow();
    });

    it('rejects non-strings', () => {
      expect(() => assertValidGcode(123 as unknown as string)).toThrow(MoonrakerValidationError);
    });

    it('rejects empty scripts', () => {
      expect(() => assertValidGcode('')).toThrow(MoonrakerValidationError);
      expect(() => assertValidGcode('  \n\t')).toThrow(MoonrakerValidationError);
    });

    it('rejects control characters', () => {
      expect(() => assertValidGcode('G28\u0000')).toThrow(MoonrakerValidationError);
      expect(() => assertValidGcode('G28\u007F')).toThrow(MoonrakerValidationError);
    });
  });

  describe('assertValidObjectName', () => {
    it('accepts safe names', () => {
      expect(() => assertValidObjectName('Object_1')).not.toThrow();
      expect(() => assertValidObjectName('a.b-c:d')).not.toThrow();
    });

    it('rejects non-strings, empty names, and invalid characters', () => {
      expect(() => assertValidObjectName(1 as unknown as string)).toThrow(MoonrakerValidationError);
      expect(() => assertValidObjectName('')).toThrow(MoonrakerValidationError);
      expect(() => assertValidObjectName('x; M112')).toThrow(MoonrakerValidationError);
      expect(() => assertValidObjectName('name with spaces')).toThrow(MoonrakerValidationError);
    });

    it('uses the provided field name in messages', () => {
      expect(() => assertValidObjectName('', 'sensor name')).toThrow(/sensor name/);
    });
  });

  describe('assertValidFilename', () => {
    it('accepts safe relative paths', () => {
      expect(() => assertValidFilename('a.gcode')).not.toThrow();
      expect(() => assertValidFilename('sub dir/a.gcode')).not.toThrow();
      expect(() => assertValidFilename('subdir/a-b_c.2024.gcode')).not.toThrow();
    });

    it('rejects non-strings, empty names, and control characters', () => {
      expect(() => assertValidFilename(1 as unknown as string)).toThrow(MoonrakerValidationError);
      expect(() => assertValidFilename(' ')).toThrow(MoonrakerValidationError);
      expect(() => assertValidFilename('a\u0000.gcode')).toThrow(MoonrakerValidationError);
    });

    it('rejects absolute and Windows drive paths', () => {
      expect(() => assertValidFilename('/tmp/a.gcode')).toThrow(MoonrakerValidationError);
      expect(() => assertValidFilename('C:\\tmp\\a.gcode')).toThrow(MoonrakerValidationError);
      expect(() => assertValidFilename('C:/tmp/a.gcode')).toThrow(MoonrakerValidationError);
    });

    it('rejects path traversal', () => {
      expect(() => assertValidFilename('../a.gcode')).toThrow(MoonrakerValidationError);
      expect(() => assertValidFilename('dir/../a.gcode')).toThrow(MoonrakerValidationError);
      expect(() => assertValidFilename('dir\\..\\a.gcode')).toThrow(MoonrakerValidationError);
    });
  });

  describe('assertValidTemperature', () => {
    it('accepts finite temperatures in range', () => {
      expect(() => assertValidTemperature(0, 'bed')).not.toThrow();
      expect(() => assertValidTemperature(22.5, 'bed')).not.toThrow();
      expect(() => assertValidTemperature(1000, 'bed')).not.toThrow();
    });

    it('rejects non-numbers and non-finite values', () => {
      expect(() => assertValidTemperature('22' as unknown as number, 'bed')).toThrow(MoonrakerValidationError);
      expect(() => assertValidTemperature(NaN, 'bed')).toThrow(MoonrakerValidationError);
      expect(() => assertValidTemperature(Infinity, 'bed')).toThrow(MoonrakerValidationError);
    });

    it('rejects out-of-range values', () => {
      expect(() => assertValidTemperature(-1, 'bed')).toThrow(MoonrakerValidationError);
      expect(() => assertValidTemperature(1001, 'bed')).toThrow(MoonrakerValidationError);
      expect(() => assertValidTemperature(2000, 'bed')).toThrow(/bed/);
    });
  });

  describe('assertValidObjectQuery', () => {
    it('accepts valid queries', () => {
      expect(() => assertValidObjectQuery({})).not.toThrow();
      expect(() => assertValidObjectQuery({ extruder: null })).not.toThrow();
      expect(() => assertValidObjectQuery({ extruder: undefined })).not.toThrow();
      expect(() => assertValidObjectQuery({ extruder: ['temperature', 'target'] })).not.toThrow();
      expect(() => assertValidObjectQuery({ 'temperature_sensor chamber': ['temperature'] })).not.toThrow();
    });

    it('rejects non-objects', () => {
      expect(() => assertValidObjectQuery(null as unknown as Record<string, string[]>)).toThrow(
        MoonrakerValidationError,
      );
      expect(() => assertValidObjectQuery([] as unknown as Record<string, string[]>)).toThrow(
        MoonrakerValidationError,
      );
    });

    it('rejects unsafe object names', () => {
      expect(() => assertValidObjectQuery({ '': null })).toThrow(MoonrakerValidationError);
      expect(() => assertValidObjectQuery({ 'a\nb': null })).toThrow(MoonrakerValidationError);
    });

    it('rejects invalid attribute requests', () => {
      expect(() => assertValidObjectQuery({ extruder: 'temperature' as unknown as string[] })).toThrow(
        MoonrakerValidationError,
      );
      expect(() => assertValidObjectQuery({ extruder: [1 as unknown as string] })).toThrow(
        MoonrakerValidationError,
      );
    });
  });
});
