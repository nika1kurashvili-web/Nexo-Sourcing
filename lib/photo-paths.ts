// Where the small copy of a stored photo lives. Pure, shared by the server code and the tests.
export const thumbPath = (objectPath: string) => `thumbs/${objectPath}.webp`;
export const withThumbs = (paths: string[]) => paths.flatMap(path => [path, thumbPath(path)]);
