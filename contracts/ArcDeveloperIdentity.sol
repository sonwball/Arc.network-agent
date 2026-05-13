// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice A minimal identity contract deployed by an Arc developer wallet.
contract ArcDeveloperIdentity {
    address public immutable developer;
    uint256 public immutable createdAt;
    string public displayName;

    event DeveloperIdentityCreated(address indexed developer, string displayName);
    event DisplayNameUpdated(address indexed developer, string displayName);

    error NotDeveloper();
    error EmptyDisplayName();

    constructor(string memory initialDisplayName) {
        if (bytes(initialDisplayName).length == 0) revert EmptyDisplayName();
        developer = msg.sender;
        createdAt = block.timestamp;
        displayName = initialDisplayName;

        emit DeveloperIdentityCreated(msg.sender, initialDisplayName);
    }

    function updateDisplayName(string calldata nextDisplayName) external {
        if (msg.sender != developer) revert NotDeveloper();
        if (bytes(nextDisplayName).length == 0) revert EmptyDisplayName();
        displayName = nextDisplayName;

        emit DisplayNameUpdated(msg.sender, nextDisplayName);
    }
}
