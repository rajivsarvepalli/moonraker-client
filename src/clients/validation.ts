import { MoonrakerValidationError } from '../errors';

// Object names are interpolated into gcode (EXCLUDE_OBJECT NAME=...), so allow
// only characters that cannot break out of the gcode argument or inject a new
// command.
const OBJECT_NAME_PATTERN = /^[A-Za-z0-9_.:-]+$/;

// Klipper allows newlines to separate multiple gcode commands, so \n, \r, and
// \t are permitted. Other C0/C1 control characters may truncate or confuse the
// printer's parser.
// eslint-disable-next-line no-control-regex
const INVALID_GCODE_CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
// eslint-disable-next-line no-control-regex
const INVALID_FILENAME_CHARACTERS = /[\u0000-\u001F\u007F-\u009F]/;

const MAX_TEMPERATURE = 1000;

export function assertValidGcode(gcode: string): void {
  if (typeof gcode !== 'string') {
    throw new MoonrakerValidationError('gcode must be a string');
  }

  if (gcode.trim().length === 0) {
    throw new MoonrakerValidationError('gcode must not be empty');
  }

  if (INVALID_GCODE_CONTROL_CHARACTERS.test(gcode)) {
    throw new MoonrakerValidationError('gcode contains invalid control characters');
  }
}

export function assertValidObjectName(objectName: string, fieldName = 'object name'): void {
  if (typeof objectName !== 'string') {
    throw new MoonrakerValidationError(`${fieldName} must be a string`);
  }

  if (objectName.length === 0) {
    throw new MoonrakerValidationError(`${fieldName} must not be empty`);
  }

  if (!OBJECT_NAME_PATTERN.test(objectName)) {
    throw new MoonrakerValidationError(
      `${fieldName} may only contain letters, numbers, underscores, periods, colons, and hyphens`,
    );
  }
}

export function assertValidFilename(filename: string): void {
  if (typeof filename !== 'string') {
    throw new MoonrakerValidationError('filename must be a string');
  }

  if (filename.trim().length === 0) {
    throw new MoonrakerValidationError('filename must not be empty');
  }

  if (INVALID_FILENAME_CHARACTERS.test(filename)) {
    throw new MoonrakerValidationError('filename contains invalid control characters');
  }

  if (filename.startsWith('/') || /^[A-Za-z]:[\\/]/.test(filename)) {
    throw new MoonrakerValidationError('filename must be relative to the gcode directory');
  }

  const segments = filename.split(/[\\/]+/);
  if (segments.some((segment) => segment === '..')) {
    throw new MoonrakerValidationError('filename must not contain path traversal segments');
  }
}

export function assertValidTemperature(temperature: number, label: string): void {
  if (typeof temperature !== 'number' || !Number.isFinite(temperature)) {
    throw new MoonrakerValidationError(`${label} temperature must be a finite number`);
  }

  if (temperature < 0 || temperature > MAX_TEMPERATURE) {
    throw new MoonrakerValidationError(
      `${label} temperature must be between 0 and ${MAX_TEMPERATURE}`,
    );
  }
}

export function assertValidObjectQuery(
  objects: Record<string, string[] | null | undefined>,
): void {
  if (objects === null || typeof objects !== 'object' || Array.isArray(objects)) {
    throw new MoonrakerValidationError('printer object query must be an object');
  }

  for (const [objectName, attributes] of Object.entries(objects)) {
    if (objectName.trim().length === 0) {
      throw new MoonrakerValidationError('printer object name must not be empty');
    }

    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001F\u007F]/.test(objectName)) {
      throw new MoonrakerValidationError('printer object name contains invalid control characters');
    }

    if (
      attributes !== undefined &&
      attributes !== null &&
      (!Array.isArray(attributes) || attributes.some((attribute) => typeof attribute !== 'string'))
    ) {
      throw new MoonrakerValidationError(
        `attributes for printer object '${objectName}' must be an array of strings or null`,
      );
    }
  }
}
